/**
 * export.worker — deterministic offline render (§1.2, §5 risk #9).
 *
 * Walks the timeline frame by frame with the SAME compositor as preview
 * (WYSIWYG), waits for exact frames (no realtime shortcuts), encodes with a
 * hardware VideoEncoder under encodeQueueSize backpressure, muxes straight
 * into an OPFS file via mp4-muxer (constant memory), and burns captions in.
 * Audio arrives pre-mixed from the main thread's OfflineAudioContext.
 */
import { frameToUs, projectDurationUs, type Project } from '@ave/core-timeline';
import { getFileHandle, getDirHandle, opfsPaths, readFileBlob } from '@ave/storage';
import { expose, type RpcEndpoint } from '@ave/workers-rpc';
import { FileSystemWritableFileStreamTarget, Muxer } from 'mp4-muxer';
import { activeClipAt, drawBackground, drawMediaLayer, drawSubtitle } from './playback/compositor';
import { VideoSource } from './playback/videoSource';

export interface ExportRequest {
  project: Project;
  jobId: string;
  fileName: string;
  videoBitrate: number;
  /** Pre-mixed stereo PCM (from the main thread's OfflineAudioContext). */
  audio: { left: Float32Array; right: Float32Array; sampleRate: number } | null;
}

export interface ExportProgressEvent {
  jobId: string;
  pct: number;
  message: string;
}

export interface ExportResult {
  path: string;
  byteSize: number;
  durationS: number;
}

export interface ExportWorkerEvents extends Record<string, unknown> {
  progress: ExportProgressEvent;
}

let emitProgress: (event: ExportProgressEvent) => void = () => undefined;

const AUDIO_CHUNK_FRAMES = 4800; // 100ms @ 48k

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pickVideoCodec(width: number, height: number, bitrate: number): Promise<string> {
  for (const codec of ['avc1.640033', 'avc1.640028', 'avc1.4d0028', 'avc1.42001f']) {
    try {
      const support = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate });
      if (support.supported) return codec;
    } catch {
      /* try next */
    }
  }
  throw new Error('no supported H.264 encoder profile on this device');
}

async function encodeAudio(
  muxer: Muxer<FileSystemWritableFileStreamTarget>,
  audio: NonNullable<ExportRequest['audio']>,
): Promise<void> {
  const { left, right, sampleRate } = audio;
  const encoder = await new Promise<AudioEncoder>((resolve, reject) => {
    const enc = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta ?? {}),
      error: reject,
    });
    enc.configure({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: 2,
      bitrate: 192_000,
    });
    resolve(enc);
  });

  const total = left.length;
  for (let offset = 0; offset < total; offset += AUDIO_CHUNK_FRAMES) {
    const frames = Math.min(AUDIO_CHUNK_FRAMES, total - offset);
    const planar = new Float32Array(frames * 2);
    planar.set(left.subarray(offset, offset + frames), 0);
    planar.set(right.subarray(offset, offset + frames), frames);
    encoder.encode(
      new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: frames,
        numberOfChannels: 2,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: planar,
      }),
    );
    while (encoder.encodeQueueSize > 8) await sleep(2);
  }
  await encoder.flush();
  encoder.close();
}

const api = {
  ping: () => 'pong' as const,

  exportVideo: async (request: ExportRequest): Promise<ExportResult> => {
    const { project, jobId, fileName, videoBitrate, audio } = request;
    const progress = (pct: number, message: string) =>
      emitProgress({ jobId, pct: Math.min(100, Math.round(pct)), message });

    const { width, height } = project.settings;
    const fps = project.settings.fps;
    const durationUs = projectDurationUs(project);
    if (durationUs === 0) throw new Error('timeline is empty — nothing to export');

    // --- Open sources for every referenced asset (video + images).
    progress(1, 'opening sources');
    const videoSources = new Map<string, VideoSource>();
    const imageSources = new Map<string, ImageBitmap>();
    const usedAssetIds = new Set<string>();
    for (const track of project.timeline.tracks) {
      for (const clip of track.clips) {
        if (clip.kind === 'media') usedAssetIds.add(clip.assetId);
      }
    }
    for (const assetId of usedAssetIds) {
      const asset = project.assets[assetId];
      if (!asset) continue;
      const blob = await readFileBlob(asset.opfs.original);
      if (!blob) continue;
      if (asset.kind === 'video') {
        const source = await VideoSource.open(blob);
        if (source) videoSources.set(assetId, source);
      } else if (asset.kind === 'image') {
        try {
          imageSources.set(assetId, await createImageBitmap(blob));
        } catch {
          /* skip broken image */
        }
      }
    }

    // --- Output file + muxer.
    await getDirHandle(opfsPaths.exportsDir(project.id), { create: true });
    const outPath = opfsPaths.exportFile(project.id, fileName);
    const fileHandle = await getFileHandle(outPath, { create: true });
    const writable = await fileHandle.createWritable();

    const muxer = new Muxer({
      target: new FileSystemWritableFileStreamTarget(writable),
      video: { codec: 'avc', width, height },
      ...(audio
        ? { audio: { codec: 'aac', numberOfChannels: 2, sampleRate: audio.sampleRate } }
        : {}),
      fastStart: false,
      firstTimestampBehavior: 'offset',
    });

    try {
      // --- Audio first (fast); mp4-muxer interleaves per-track internally.
      if (audio) {
        progress(3, 'encoding audio');
        await encodeAudio(muxer as Muxer<FileSystemWritableFileStreamTarget>, audio);
      }

      // --- Video frames.
      const codec = await pickVideoCodec(width, height, videoBitrate);
      let encoderError: Error | null = null;
      const encoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta ?? {}),
        error: (err) => {
          encoderError = err instanceof Error ? err : new Error(String(err));
        },
      });
      encoder.configure({
        codec,
        width,
        height,
        bitrate: videoBitrate,
        framerate: fps.num / fps.den,
        latencyMode: 'quality',
      });

      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable in export worker');

      const totalFrames = Math.ceil((durationUs * fps.num) / (1_000_000 * fps.den));
      const keyEvery = Math.max(1, Math.round((2 * fps.num) / fps.den)); // ~2s GOP

      for (let n = 0; n < totalFrames; n += 1) {
        if (encoderError) throw encoderError;
        const tUs = frameToUs(n, fps);

        drawBackground(ctx, canvas, project);
        const tracks = [...project.timeline.tracks].reverse();
        for (const track of tracks) {
          if (track.muted || track.kind === 'audio' || track.kind === 'subtitle') continue;
          const clip = activeClipAt(track, tUs);
          if (!clip || clip.kind !== 'media') continue;
          const asset = project.assets[clip.assetId];
          if (!asset) continue;

          if (asset.kind === 'image') {
            const bitmap = imageSources.get(asset.id);
            if (bitmap) {
              drawMediaLayer(
                ctx,
                canvas,
                { source: bitmap, width: bitmap.width, height: bitmap.height, rotation: 0 },
                clip,
                tUs,
              );
            }
            continue;
          }
          const source = videoSources.get(asset.id);
          if (!source) continue;
          const sourceTimeUs =
            clip.sourceInUs +
            Math.round(((tUs - clip.timelineInUs) * clip.speed.num) / clip.speed.den);
          const frame = await source.frameForExport(sourceTimeUs);
          if (frame) {
            drawMediaLayer(
              ctx,
              canvas,
              {
                source: frame,
                width: source.track.width,
                height: source.track.height,
                rotation: source.track.rotation,
              },
              clip,
              tUs,
            );
          }
        }
        // Captions burn in on top.
        for (const track of tracks) {
          if (track.kind !== 'subtitle' || track.muted) continue;
          const clip = activeClipAt(track, tUs);
          if (clip && clip.kind === 'subtitle') drawSubtitle(ctx, canvas, clip, tUs);
        }

        const videoFrame = new VideoFrame(canvas, {
          timestamp: tUs,
          duration: frameToUs(n + 1, fps) - tUs,
        });
        while (encoder.encodeQueueSize > 4) await sleep(2);
        encoder.encode(videoFrame, { keyFrame: n % keyEvery === 0 });
        videoFrame.close();

        if (n % 10 === 0) {
          progress(5 + (n / totalFrames) * 90, `rendering frame ${n + 1}/${totalFrames}`);
        }
      }

      await encoder.flush();
      encoder.close();
      if (encoderError) throw encoderError;

      progress(97, 'finalizing container');
      muxer.finalize();
      await writable.close();
    } catch (err) {
      try {
        await writable.close();
      } catch {
        /* already closed */
      }
      throw err;
    } finally {
      for (const source of videoSources.values()) source.dispose();
      for (const bitmap of imageSources.values()) bitmap.close();
    }

    const finalBlob = await readFileBlob(outPath);
    progress(100, 'done');
    return {
      path: outPath,
      byteSize: finalBlob?.size ?? 0,
      durationS: durationUs / 1_000_000,
    };
  },
};

export type ExportWorkerApi = typeof api;

const handle = expose<ExportWorkerApi, ExportWorkerEvents>(api, self as unknown as RpcEndpoint);
emitProgress = (event) => handle.emit('progress', event);
