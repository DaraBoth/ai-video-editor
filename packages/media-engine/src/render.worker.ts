/**
 * render.worker — WebGPU compositor lane (ARCHITECTURE.md §1.2).
 * Phase 2: boot/health + authoritative GPU probe from inside the worker
 * (adapter availability can differ from the main thread).
 * Phase 4 adds: OffscreenCanvas adoption, layer compositing, effect graph,
 * playback scheduler.
 */
import { computeRenderTier, probeWebGl2, probeWebGpu, type RenderTier } from '@ave/gpu';
import { expose, type RpcEndpoint } from '@ave/workers-rpc';
import { probeWebCodecs, type WebCodecsSupport } from './codecs';

export interface RenderWorkerDescription {
  name: 'render';
  tier: RenderTier;
  webgpuAdapter: string | null;
  maxTextureDimension2D: number | null;
  offscreenCanvas: boolean;
  webCodecs: WebCodecsSupport;
}

const api = {
  ping: () => 'pong' as const,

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
};

export type RenderWorkerApi = typeof api;

expose(api, self as unknown as RpcEndpoint);
