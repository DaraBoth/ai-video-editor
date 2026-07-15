/**
 * VideoSource — per-asset decode management for playback (render.worker only).
 *
 * Pull model (§1.4): the compositor asks `frameAt(tUs)` every vsync; the
 * source keeps a small decoded-frame queue ahead of the target, seeks by
 * resetting to the nearest keyframe, and closes every superseded frame
 * immediately (single-owner discipline — §5 risk #2).
 */
import { demuxPlaybackTrack, type PlaybackTrack, type SampleRef } from '../demux/mp4Demuxer';

const QUEUE_MAX = 10;
const DECODE_QUEUE_MAX = 6;
const AHEAD_US = 600_000; // decode this far past the playhead
const BACKWARD_TOLERANCE_US = 120_000;
const FORWARD_JUMP_US = 1_500_000;
const READ_BATCH_BYTES = 3 * 1024 * 1024;

export class VideoSource {
  private decoder: VideoDecoder | null = null;
  private queue: VideoFrame[] = [];
  private current: VideoFrame | null = null;
  private feedIndex = 0;
  private targetUs = 0;
  private pumping = false;
  private disposed = false;
  private configured = false;

  private constructor(
    private readonly blob: Blob,
    readonly track: PlaybackTrack,
    /**
     * Export runs long, in a backgrounded/non-visible tab (agent-driven or
     * just unattended); Chrome reclaims *hardware* decode/encode sessions
     * after a period of tab invisibility ("Codec reclaimed due to
     * inactivity"), which aborts the render. Software codecs aren't subject
     * to that reclamation. Live preview keeps hardware (default) for speed.
     */
    private readonly preferSoftware = false,
  ) {}

  static async open(blob: Blob, options: { preferSoftware?: boolean } = {}): Promise<VideoSource | null> {
    const track = await demuxPlaybackTrack(blob);
    if (!track || track.samples.length === 0) return null;

    const preferSoftware = options.preferSoftware ?? false;
    const config = VideoSource.decoderConfig(track, preferSoftware);
    try {
      const support = await VideoDecoder.isConfigSupported(config);
      if (!support.supported) return null;
    } catch {
      return null;
    }
    return new VideoSource(blob, track, preferSoftware);
  }

  private static decoderConfig(track: PlaybackTrack, preferSoftware: boolean): VideoDecoderConfig {
    const config: VideoDecoderConfig = {
      codec: track.codec,
      codedWidth: track.width,
      codedHeight: track.height,
      ...(preferSoftware ? { hardwareAcceleration: 'prefer-software' as const } : {}),
    };
    if (track.description) config.description = track.description;
    return config;
  }

  /**
   * Best decoded frame for time tUs (may be slightly older while decode
   * catches up, or null right after a cold seek). Never closes the returned
   * frame while it remains `current`.
   */
  frameAt(tUs: number): VideoFrame | null {
    if (this.disposed) return null;
    this.targetUs = tUs;

    if (this.needsReset(tUs)) this.reset(tUs);
    void this.pump();

    // Promote the newest queued frame with timestamp <= t.
    let promoted = false;
    while (this.queue.length > 0 && this.queue[0]!.timestamp <= tUs) {
      const frame = this.queue.shift()!;
      this.current?.close();
      this.current = frame;
      promoted = true;
    }
    // Hold the last frame during stalls; only null before first decode.
    void promoted;
    return this.current;
  }

  private needsReset(tUs: number): boolean {
    if (!this.decoder) return true;
    const anchor = this.current?.timestamp ?? this.queue[0]?.timestamp ?? null;
    if (anchor === null) return false; // cold decode already in flight
    if (tUs < anchor - BACKWARD_TOLERANCE_US) return true;
    const horizon = this.lastQueuedUs() ?? anchor;
    return tUs > horizon + FORWARD_JUMP_US;
  }

  private lastQueuedUs(): number | null {
    return this.queue.length > 0 ? this.queue[this.queue.length - 1]!.timestamp : null;
  }

  private keyframeIndexBefore(tUs: number): number {
    let best = 0;
    for (let i = 0; i < this.track.samples.length; i += 1) {
      const sample = this.track.samples[i]!;
      if (sample.key && sample.tUs <= tUs) best = i;
      if (sample.tUs > tUs) break;
    }
    return best;
  }

  private reset(tUs: number): void {
    for (const frame of this.queue) frame.close();
    this.queue = [];
    this.current?.close();
    this.current = null;

    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.decoder = new VideoDecoder({
      output: (frame) => this.onFrame(frame),
      error: () => this.recreateOnError(),
    });
    this.decoder.configure(VideoSource.decoderConfig(this.track, this.preferSoftware));
    this.configured = true;
    this.feedIndex = this.keyframeIndexBefore(tUs);
  }

  private recreateOnError(): void {
    // Hardware decoders occasionally fault on seeks; a reset recovers.
    this.configured = false;
  }

  private onFrame(frame: VideoFrame): void {
    if (this.disposed) {
      frame.close();
      return;
    }
    // Drop frames far behind the target (decode-to-catch-up after a seek).
    if (frame.timestamp + 1 < this.targetUs - BACKWARD_TOLERANCE_US && this.queue.length === 0) {
      this.current?.close();
      this.current = frame; // still useful as a stand-in while seeking
      return;
    }
    this.queue.push(frame);
    this.queue.sort((a, b) => a.timestamp - b.timestamp);
    while (this.queue.length > QUEUE_MAX) this.queue.shift()!.close();
  }

  private async pump(): Promise<void> {
    if (this.pumping || this.disposed) return;
    if (!this.decoder || !this.configured) {
      if (!this.disposed) this.reset(this.targetUs);
    }
    const decoder = this.decoder;
    if (!decoder || decoder.state !== 'configured') return;

    this.pumping = true;
    try {
      while (
        !this.disposed &&
        decoder.state === 'configured' &&
        decoder.decodeQueueSize < DECODE_QUEUE_MAX &&
        this.queue.length < QUEUE_MAX &&
        this.feedIndex < this.track.samples.length
      ) {
        const horizon = this.targetUs + AHEAD_US;
        if (this.track.samples[this.feedIndex]!.tUs > horizon && this.queue.length > 1) break;

        const batch = this.nextBatch();
        if (batch.length === 0) break;
        const first = batch[0]!;
        const last = batch[batch.length - 1]!;
        const bytes = await this.blob.slice(first.offset, last.offset + last.size).arrayBuffer();

        for (const sample of batch) {
          if (this.disposed || decoder.state !== 'configured') break;
          const data = new Uint8Array(bytes, sample.offset - first.offset, sample.size);
          decoder.decode(
            new EncodedVideoChunk({
              type: sample.key ? 'key' : 'delta',
              timestamp: sample.tUs,
              duration: sample.durationUs,
              data,
            }),
          );
        }
      }
      // Flush at end of stream so trailing frames emerge.
      if (
        !this.disposed &&
        decoder.state === 'configured' &&
        this.feedIndex >= this.track.samples.length
      ) {
        await decoder.flush().catch(() => undefined);
      }
    } finally {
      this.pumping = false;
    }
  }

  /** Consecutive samples (file order) capped by byte budget. */
  private nextBatch(): SampleRef[] {
    const batch: SampleRef[] = [];
    let bytes = 0;
    while (this.feedIndex < this.track.samples.length && bytes < READ_BATCH_BYTES) {
      const sample = this.track.samples[this.feedIndex]!;
      if (batch.length > 0) {
        const prev = batch[batch.length - 1]!;
        if (sample.offset < prev.offset) break; // non-monotonic layout: stop the batch
      }
      batch.push(sample);
      bytes += sample.size;
      this.feedIndex += 1;
    }
    return batch;
  }

  /**
   * Export lane: WAIT for the exact frame covering tUs (monotonic walk).
   * Unlike frameAt(), never returns a stale frame silently — it pumps until
   * the frame after tUs exists (proof the current one is right) or EOS.
   */
  async frameForExport(tUs: number): Promise<VideoFrame | null> {
    if (this.disposed) return null;
    this.targetUs = tUs;
    if (this.needsReset(tUs)) this.reset(tUs);

    const deadline = performance.now() + 10_000;
    for (;;) {
      while (this.queue.length > 0 && this.queue[0]!.timestamp <= tUs) {
        const frame = this.queue.shift()!;
        this.current?.close();
        this.current = frame;
      }
      const nextTs = this.queue[0]?.timestamp ?? null;
      const endOfStream =
        this.feedIndex >= this.track.samples.length &&
        (this.decoder?.decodeQueueSize ?? 0) === 0 &&
        !this.pumping;

      if (this.current && nextTs !== null && nextTs > tUs) return this.current;
      if (this.current && endOfStream) return this.current;
      if (!this.current && nextTs !== null && nextTs > tUs) {
        // Target precedes the first frame — show the first frame.
        this.current = this.queue.shift()!;
        return this.current;
      }
      if (endOfStream || performance.now() > deadline) return this.current;

      await this.pump();
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const frame of this.queue) frame.close();
    this.queue = [];
    this.current?.close();
    this.current = null;
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.decoder = null;
  }
}
