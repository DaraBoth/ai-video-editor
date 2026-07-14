/**
 * Timeline audio for export: segmented OfflineAudioContext mixdown → AAC.
 *
 * Long-timeline safe (§ agent-mode requirement: 50+ minutes of clips): audio
 * renders in 4-minute windows and streams through a single AudioEncoder, so
 * peak memory is one segment (~90 MB) instead of the whole timeline (~1 GB+).
 * Decoded source buffers live in a small LRU. Workers can't run AudioContexts,
 * so this stage is main-thread; the compressed AAC chunks (small) transfer to
 * export.worker for muxing.
 */
import { projectDurationUs, type MediaClip, type Project, type Track } from '@ave/core-timeline';
import type { EncodedAudioTrack } from '@ave/media-engine';
import { readFileBlob } from '@ave/storage';

const SAMPLE_RATE = 48000;
const SEGMENT_S = 240;
const CHUNK_FRAMES = 4800; // 100 ms per AudioData
const DECODE_CACHE_MAX = 8;

interface AudioClipRef {
  clip: MediaClip;
}

function eligibleClips(project: Project): AudioClipRef[] {
  const refs: AudioClipRef[] = [];
  const trackOk = (track: Track) =>
    !track.muted && (track.kind === 'video' || track.kind === 'audio');
  for (const track of project.timeline.tracks) {
    if (!trackOk(track)) continue;
    for (const clip of track.clips) {
      if (clip.kind !== 'media' || clip.audio.muted || clip.audio.gain <= 0) continue;
      if (!project.assets[clip.assetId]?.media.audio) continue;
      refs.push({ clip });
    }
  }
  return refs;
}

/** Piecewise-linear gain envelope value at absolute timeline time tUs. */
function gainAt(clip: MediaClip, tUs: number): number {
  const start = clip.timelineInUs;
  const end = start + clip.durationUs;
  let gain = clip.audio.gain;
  if (clip.audio.fadeInUs > 0 && tUs < start + clip.audio.fadeInUs) {
    gain = Math.min(gain, (clip.audio.gain * (tUs - start)) / clip.audio.fadeInUs);
  }
  if (clip.audio.fadeOutUs > 0 && tUs > end - clip.audio.fadeOutUs) {
    gain = Math.min(gain, (clip.audio.gain * (end - tUs)) / clip.audio.fadeOutUs);
  }
  return Math.max(0, gain);
}

export async function encodeTimelineAudioAac(
  project: Project,
  onProgress?: (fraction: number) => void,
): Promise<EncodedAudioTrack | null> {
  const durationUs = projectDurationUs(project);
  if (durationUs === 0) return null;
  const refs = eligibleClips(project);
  if (refs.length === 0) return null;

  // Small decode LRU — 51 one-minute clips would otherwise hold ~1.2 GB.
  const cache = new Map<string, AudioBuffer>();
  const decodeCtx = new OfflineAudioContext(2, 1, SAMPLE_RATE);
  async function bufferFor(assetId: string, path: string): Promise<AudioBuffer | null> {
    const hit = cache.get(assetId);
    if (hit) {
      cache.delete(assetId);
      cache.set(assetId, hit); // refresh LRU position
      return hit;
    }
    const blob = await readFileBlob(path);
    if (!blob) return null;
    try {
      const buffer = await decodeCtx.decodeAudioData(await blob.arrayBuffer());
      cache.set(assetId, buffer);
      while (cache.size > DECODE_CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
      return buffer;
    } catch {
      return null;
    }
  }

  const chunks: EncodedAudioTrack['chunks'] = [];
  let description: Uint8Array | null = null;
  let encoderError: Error | null = null;

  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const desc = meta?.decoderConfig?.description;
      if (!description && desc) {
        const view = ArrayBuffer.isView(desc)
          ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength)
          : new Uint8Array(desc);
        description = view.slice(); // own copy, detached from encoder internals
      }
      const data = new ArrayBuffer(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, timestamp: chunk.timestamp, duration: chunk.duration ?? 0 });
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });
  encoder.configure({
    codec: 'mp4a.40.2',
    sampleRate: SAMPLE_RATE,
    numberOfChannels: 2,
    bitrate: 192_000,
  });

  const segmentUs = SEGMENT_S * 1_000_000;
  for (let segStartUs = 0; segStartUs < durationUs; segStartUs += segmentUs) {
    if (encoderError) throw encoderError;
    const segEndUs = Math.min(segStartUs + segmentUs, durationUs);
    const frames = Math.round(((segEndUs - segStartUs) / 1_000_000) * SAMPLE_RATE);
    if (frames <= 0) break;

    const ctx = new OfflineAudioContext(2, frames, SAMPLE_RATE);
    let scheduledAny = false;

    for (const { clip } of refs) {
      const clipStartUs = clip.timelineInUs;
      const clipEndUs = clipStartUs + clip.durationUs;
      if (clipEndUs <= segStartUs || clipStartUs >= segEndUs) continue;

      const asset = project.assets[clip.assetId]!;
      const buffer = await bufferFor(asset.id, asset.opfs.original);
      if (!buffer) continue;

      const speed = clip.speed.num / clip.speed.den;
      const playStartUs = Math.max(clipStartUs, segStartUs);
      const playEndUs = Math.min(clipEndUs, segEndUs);
      const whenS = (playStartUs - segStartUs) / 1_000_000;
      const skipUs = playStartUs - clipStartUs;
      const sourceOffsetS = (clip.sourceInUs + skipUs * speed) / 1_000_000;
      const sourceDurationS = ((playEndUs - playStartUs) * speed) / 1_000_000;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = speed;

      // Piecewise-linear envelope sampled at the breakpoints inside the window.
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(gainAt(clip, playStartUs), whenS);
      const breakpoints = [
        clipStartUs + clip.audio.fadeInUs,
        clipEndUs - clip.audio.fadeOutUs,
        playEndUs,
      ]
        .filter((t) => t > playStartUs && t <= playEndUs)
        .sort((a, b) => a - b);
      for (const bp of breakpoints) {
        gain.gain.linearRampToValueAtTime(
          Math.max(0.0001, gainAt(clip, bp)),
          whenS + (bp - playStartUs) / 1_000_000,
        );
      }

      source.connect(gain).connect(ctx.destination);
      source.start(whenS, Math.max(0, sourceOffsetS), Math.max(0.01, sourceDurationS));
      scheduledAny = true;
    }

    // Silent segments still encode (zeros) so the AAC track stays continuous.
    const rendered = scheduledAny ? await ctx.startRendering() : null;
    const left = rendered ? rendered.getChannelData(0) : new Float32Array(frames);
    const right = rendered
      ? rendered.numberOfChannels > 1
        ? rendered.getChannelData(1)
        : rendered.getChannelData(0)
      : new Float32Array(frames);

    for (let i = 0; i < frames; i += CHUNK_FRAMES) {
      const n = Math.min(CHUNK_FRAMES, frames - i);
      const planar = new Float32Array(n * 2);
      planar.set(left.subarray(i, i + n), 0);
      planar.set(right.subarray(i, i + n), n);
      encoder.encode(
        new AudioData({
          format: 'f32-planar',
          sampleRate: SAMPLE_RATE,
          numberOfFrames: n,
          numberOfChannels: 2,
          timestamp: segStartUs + Math.round((i / SAMPLE_RATE) * 1_000_000),
          data: planar,
        }),
      );
      while (encoder.encodeQueueSize > 8) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
    }
    onProgress?.(segEndUs / durationUs);
  }

  await encoder.flush();
  encoder.close();
  if (encoderError) throw encoderError;

  return { codec: 'mp4a.40.2', sampleRate: SAMPLE_RATE, numberOfChannels: 2, description, chunks };
}
