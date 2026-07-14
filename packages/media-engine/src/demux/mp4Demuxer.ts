/**
 * MP4/MOV probe built on mp4box.js (ARCHITECTURE.md §1.5: mp4box demuxes,
 * WebCodecs decodes; ffmpeg.wasm is a fallback lane for exotic containers).
 *
 * Memory discipline: buffers are fed sequentially and mp4box returns the next
 * offset it wants — mdat bodies are SKIPPED, so probing a 40 GB moov-at-end
 * file reads only box headers + moov. Sample payloads are later read straight
 * from the Blob via the sample table's byte offsets (no second parse).
 */
import MP4Box, { type MP4ArrayBuffer, type MP4Info, type TrakBox } from 'mp4box';
import type { Rational } from '@ave/core-timeline';
import { rotationFromMatrix, snapNominalFps } from './videoMeta';

const PROBE_CHUNK_BYTES = 4 * 1024 * 1024;

export interface KeyframeInfo {
  /** Composition time in µs. */
  tUs: number;
  /** Absolute byte offset + size in the file — slice the Blob to get AVCC data. */
  offset: number;
  size: number;
}

export interface VideoTrackProbe {
  trackId: number;
  codec: string;
  width: number;
  height: number;
  fps: Rational;
  rotation: 0 | 90 | 180 | 270;
  durationUs: number;
  /** avcC/hvcC decoder config bytes; null for VP9/AV1 (not needed). */
  description: Uint8Array | null;
  keyframes: KeyframeInfo[];
  sampleCount: number;
}

export interface AudioTrackProbe {
  trackId: number;
  codec: string;
  sampleRate: number;
  channels: number;
  durationUs: number;
}

export interface Mp4ProbeResult {
  durationUs: number;
  video: VideoTrackProbe | null;
  audio: AudioTrackProbe | null;
}

function extractDescription(trak: TrakBox): Uint8Array | null {
  for (const entry of trak.mdia.minf.stbl.stsd.entries) {
    const box = entry.avcC ?? entry.hvcC;
    if (box) {
      const stream = new MP4Box.DataStream(undefined, 0, MP4Box.DataStream.BIG_ENDIAN);
      box.write(stream);
      // Strip the 8-byte box header (size + fourcc): decoders want raw config.
      return new Uint8Array(stream.buffer, 8);
    }
    if (entry.vpcC ?? entry.av1C) return null; // VP9/AV1 configs are in-band
  }
  return null;
}

export async function probeMp4(blob: Blob): Promise<Mp4ProbeResult> {
  const file = MP4Box.createFile();
  const info = await feedUntilReady(file, blob);

  const durationUs = Math.round((info.duration / info.timescale) * 1_000_000);

  let video: VideoTrackProbe | null = null;
  const videoTrack = info.videoTracks[0];
  if (videoTrack && videoTrack.video) {
    const trak = file.getTrackById(videoTrack.id);
    const samples = file.getTrackSamplesInfo(videoTrack.id);
    const keyframes: KeyframeInfo[] = [];
    for (const sample of samples) {
      if (sample.is_sync) {
        keyframes.push({
          tUs: Math.round((sample.cts / sample.timescale) * 1_000_000),
          offset: sample.offset,
          size: sample.size,
        });
      }
    }
    const trackDurationS = videoTrack.duration / videoTrack.timescale;
    const fpsEstimate = trackDurationS > 0 ? videoTrack.nb_samples / trackDurationS : 0;

    video = {
      trackId: videoTrack.id,
      codec: videoTrack.codec,
      width: videoTrack.video.width,
      height: videoTrack.video.height,
      fps: snapNominalFps(fpsEstimate),
      rotation: rotationFromMatrix(trak.tkhd?.matrix ?? videoTrack.matrix),
      durationUs: Math.round(trackDurationS * 1_000_000),
      description: extractDescription(trak),
      keyframes,
      sampleCount: videoTrack.nb_samples,
    };
  }

  let audio: AudioTrackProbe | null = null;
  const audioTrack = info.audioTracks[0];
  if (audioTrack && audioTrack.audio) {
    audio = {
      trackId: audioTrack.id,
      codec: audioTrack.codec,
      sampleRate: audioTrack.audio.sample_rate,
      channels: audioTrack.audio.channel_count,
      durationUs: Math.round((audioTrack.duration / audioTrack.timescale) * 1_000_000),
    };
  }

  file.stop();
  return { durationUs, video, audio };
}

export interface SampleRef {
  /** Composition (presentation) time in µs. */
  tUs: number;
  durationUs: number;
  offset: number;
  size: number;
  key: boolean;
}

export interface PlaybackTrack {
  codec: string;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  description: Uint8Array | null;
  /** In decode (file) order — feed sequentially from a keyframe. */
  samples: SampleRef[];
}

/**
 * Full sample table for playback decode (Phase 4). Separate from probeMp4 so
 * imports stay cheap; results are cached per asset by the caller.
 */
export async function demuxPlaybackTrack(blob: Blob): Promise<PlaybackTrack | null> {
  const probe = await probeWithSamples(blob);
  return probe;
}

async function probeWithSamples(blob: Blob): Promise<PlaybackTrack | null> {
  const file = MP4Box.createFile();
  const info = await feedUntilReady(file, blob);
  const videoTrack = info.videoTracks[0];
  if (!videoTrack || !videoTrack.video) return null;

  const trak = file.getTrackById(videoTrack.id);
  const raw = file.getTrackSamplesInfo(videoTrack.id);
  const samples: SampleRef[] = raw.map((s) => ({
    tUs: Math.round((s.cts / s.timescale) * 1_000_000),
    durationUs: Math.round((s.duration / s.timescale) * 1_000_000),
    offset: s.offset,
    size: s.size,
    key: s.is_sync,
  }));
  const track: PlaybackTrack = {
    codec: videoTrack.codec,
    width: videoTrack.video.width,
    height: videoTrack.video.height,
    rotation: rotationFromMatrix(trak.tkhd?.matrix ?? videoTrack.matrix),
    description: extractDescription(trak),
    samples,
  };
  file.stop();
  return track;
}

async function feedUntilReady(
  file: ReturnType<typeof MP4Box.createFile>,
  blob: Blob,
): Promise<MP4Info> {
  return new Promise<MP4Info>((resolve, reject) => {
    let settled = false;
    file.onError = (error) => {
      if (!settled) {
        settled = true;
        reject(new Error(`mp4box: ${error}`));
      }
    };
    file.onReady = (ready) => {
      if (!settled) {
        settled = true;
        resolve(ready);
      }
    };
    void (async () => {
      try {
        let position = 0;
        while (!settled && position < blob.size) {
          const end = Math.min(position + PROBE_CHUNK_BYTES, blob.size);
          const buffer = (await blob.slice(position, end).arrayBuffer()) as MP4ArrayBuffer;
          buffer.fileStart = position;
          const next = file.appendBuffer(buffer);
          position = next > position ? next : end;
        }
        file.flush();
        if (!settled) {
          settled = true;
          reject(new Error('not a valid MP4/MOV (no moov box found)'));
        }
      } catch (err) {
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    })();
  });
}

/** Binary search: the keyframe at or before `tUs` (clamps to the first). */
export function keyframeAtOrBefore(keyframes: KeyframeInfo[], tUs: number): KeyframeInfo | null {
  if (keyframes.length === 0) return null;
  let lo = 0;
  let hi = keyframes.length - 1;
  if (tUs < keyframes[0]!.tUs) return keyframes[0]!;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (keyframes[mid]!.tUs <= tUs) lo = mid;
    else hi = mid - 1;
  }
  return keyframes[lo]!;
}
