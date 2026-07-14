/**
 * render.worker — compositor + playback scheduler (ARCHITECTURE.md §1.2/1.4).
 *
 * Owns the OffscreenCanvas. Maintains a VideoSource per referenced asset,
 * pulls the best frame per layer every animation frame, composites bottom-up,
 * draws subtitles on top. The main thread is the clock authority (audio
 * hardware time); it sends epoch syncs and this worker interpolates with
 * performance.now() between them.
 */
import type { Project, Track } from '@ave/core-timeline';
import { computeRenderTier, probeWebGl2, probeWebGpu, type RenderTier } from '@ave/gpu';
import { readFileBlob, setStorageRoot } from '@ave/storage';
import { expose, type RpcEndpoint } from '@ave/workers-rpc';
import { probeWebCodecs, type WebCodecsSupport } from './codecs';
import { activeClipAt, drawBackground, drawMediaLayer, drawSubtitle } from './playback/compositor';
import { VideoSource } from './playback/videoSource';

export interface RenderWorkerDescription {
  name: 'render';
  tier: RenderTier;
  webgpuAdapter: string | null;
  maxTextureDimension2D: number | null;
  offscreenCanvas: boolean;
  webCodecs: WebCodecsSupport;
}

interface PlaybackState {
  canvas: OffscreenCanvas | null;
  ctx: OffscreenCanvasRenderingContext2D | null;
  project: Project | null;
  playing: boolean;
  epochPlayheadUs: number;
  epochPerfMs: number;
  rafPending: boolean;
}

const state: PlaybackState = {
  canvas: null,
  ctx: null,
  project: null,
  playing: false,
  epochPlayheadUs: 0,
  epochPerfMs: 0,
  rafPending: false,
};

const videoSources = new Map<string, Promise<VideoSource | null>>();
const imageSources = new Map<string, Promise<ImageBitmap | null>>();

function playheadNowUs(): number {
  if (!state.playing) return state.epochPlayheadUs;
  return Math.max(
    0,
    Math.round(state.epochPlayheadUs + (performance.now() - state.epochPerfMs) * 1000),
  );
}

function getVideoSource(assetId: string, path: string): Promise<VideoSource | null> {
  let source = videoSources.get(assetId);
  if (!source) {
    source = (async () => {
      const blob = await readFileBlob(path);
      if (!blob) {
        console.warn(`[render] asset file missing in storage: ${path}`);
        return null;
      }
      try {
        return await VideoSource.open(blob);
      } catch (err) {
        // Corrupt/incomplete copy (e.g. import onto a full disk). Log once;
        // the cached null prevents repeated parse attempts + rejection spam.
        console.warn(`[render] cannot open ${path}:`, err instanceof Error ? err.message : err);
        return null;
      }
    })();
    videoSources.set(assetId, source);
  }
  return source;
}

function getImageSource(assetId: string, path: string): Promise<ImageBitmap | null> {
  let source = imageSources.get(assetId);
  if (!source) {
    source = (async () => {
      const blob = await readFileBlob(path);
      if (!blob) return null;
      try {
        return await createImageBitmap(blob);
      } catch {
        return null;
      }
    })();
    imageSources.set(assetId, source);
  }
  return source;
}

/** Resolved (non-promise) source lookups so the draw loop never awaits. */
const readySources = new Map<string, VideoSource>();
const readyImages = new Map<string, ImageBitmap>();

function warmSources(project: Project): void {
  for (const asset of Object.values(project.assets)) {
    if (asset.kind === 'video' && !readySources.has(asset.id)) {
      void getVideoSource(asset.id, asset.opfs.original).then((source) => {
        if (source) readySources.set(asset.id, source);
      });
    }
    if (asset.kind === 'image' && !readyImages.has(asset.id)) {
      void getImageSource(asset.id, asset.opfs.original).then((bitmap) => {
        if (bitmap) readyImages.set(asset.id, bitmap);
      });
    }
  }
}

function renderFrame(): void {
  const { ctx, canvas, project } = state;
  if (!ctx || !canvas || !project) return;

  const playheadUs = playheadNowUs();
  drawBackground(ctx, canvas, project);

  // Bottom-up: last track in the array is the bottom layer (§3.2: top → bottom).
  const tracks = [...project.timeline.tracks].reverse();
  const subtitleTracks: Track[] = [];

  for (const track of tracks) {
    if (track.kind === 'subtitle') {
      subtitleTracks.push(track);
      continue;
    }
    if (track.kind === 'audio' || track.muted) continue;

    const clip = activeClipAt(track, playheadUs);
    if (!clip || clip.kind === 'subtitle') continue;
    if (clip.kind === 'overlay') continue; // HyperFrames lane (Phase 8)

    const asset = project.assets[clip.assetId];
    if (!asset) continue;

    if (asset.kind === 'image') {
      const bitmap = readyImages.get(asset.id);
      if (bitmap) {
        drawMediaLayer(
          ctx,
          canvas,
          { source: bitmap, width: bitmap.width, height: bitmap.height, rotation: 0 },
          clip,
          playheadUs,
        );
      }
      continue;
    }

    const source = readySources.get(asset.id);
    if (!source) continue;
    const sourceTimeUs =
      clip.sourceInUs +
      Math.round(((playheadUs - clip.timelineInUs) * clip.speed.num) / clip.speed.den);
    const frame = source.frameAt(sourceTimeUs);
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
        playheadUs,
      );
    }
  }

  for (const track of subtitleTracks) {
    if (track.muted) continue;
    const clip = activeClipAt(track, playheadUs);
    if (clip && clip.kind === 'subtitle') drawSubtitle(ctx, canvas, clip, playheadUs);
  }
}

function tick(): void {
  state.rafPending = false;
  renderFrame();
  if (state.playing) scheduleTick();
}

function scheduleTick(): void {
  if (state.rafPending) return;
  state.rafPending = true;
  requestAnimationFrame(tick);
}

const api = {
  ping: () => 'pong' as const,

  /** Switch the storage root (user-picked local folder, or null for OPFS). */
  setRoot: (payload: { root: FileSystemDirectoryHandle | null }): boolean => {
    setStorageRoot(payload.root);
    // Cached sources point into the old root — rebuild lazily.
    for (const source of readySources.values()) source.dispose();
    readySources.clear();
    videoSources.clear();
    for (const bitmap of readyImages.values()) bitmap.close();
    readyImages.clear();
    imageSources.clear();
    if (state.project) warmSources(state.project);
    return true;
  },

  describe: async (): Promise<RenderWorkerDescription> => {
    const webgpu = await probeWebGpu();
    const webgl2 = probeWebGl2();
    return {
      name: 'render',
      tier: computeRenderTier(webgpu.available, webgl2),
      webgpuAdapter: webgpu.adapter,
      maxTextureDimension2D: webgpu.maxTextureDimension2D,
      offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
      webCodecs: probeWebCodecs(),
    };
  },

  setCanvas: (payload: { canvas: OffscreenCanvas }): boolean => {
    state.canvas = payload.canvas;
    state.ctx = payload.canvas.getContext('2d');
    scheduleTick();
    return state.ctx !== null;
  },

  setProject: (project: Project | null): void => {
    state.project = project;
    if (project) {
      if (
        state.canvas &&
        (state.canvas.width !== project.settings.width ||
          state.canvas.height !== project.settings.height)
      ) {
        state.canvas.width = project.settings.width;
        state.canvas.height = project.settings.height;
      }
      warmSources(project);
    } else {
      for (const source of readySources.values()) source.dispose();
      readySources.clear();
      videoSources.clear();
      for (const bitmap of readyImages.values()) bitmap.close();
      readyImages.clear();
      imageSources.clear();
    }
    scheduleTick();
  },

  play: (payload: { playheadUs: number }): void => {
    state.playing = true;
    state.epochPlayheadUs = payload.playheadUs;
    state.epochPerfMs = performance.now();
    scheduleTick();
  },

  pause: (payload: { playheadUs: number }): void => {
    state.playing = false;
    state.epochPlayheadUs = payload.playheadUs;
    scheduleTick();
  },

  seek: (payload: { playheadUs: number }): void => {
    state.epochPlayheadUs = payload.playheadUs;
    state.epochPerfMs = performance.now();
    scheduleTick();
  },

  /** Periodic clock authority sync from the main thread (audio time). */
  clockSync: (payload: { playheadUs: number }): void => {
    if (!state.playing) return;
    state.epochPlayheadUs = payload.playheadUs;
    state.epochPerfMs = performance.now();
  },
};

export type RenderWorkerApi = typeof api;

expose(api, self as unknown as RpcEndpoint);
