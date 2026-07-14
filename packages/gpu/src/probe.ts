/**
 * GPU capability probes + render-tier computation (ARCHITECTURE.md §5 risk #3).
 * Runs on the main thread AND inside render.worker (WebGPU adapters are
 * per-context; the worker's answer is authoritative for compositing).
 */

export interface WebGpuProbe {
  available: boolean;
  adapter: string | null;
  /** Limits that gate our pipeline design choices. */
  maxTextureDimension2D: number | null;
  timestampQuery: boolean;
}

export async function probeWebGpu(): Promise<WebGpuProbe> {
  const none: WebGpuProbe = {
    available: false,
    adapter: null,
    maxTextureDimension2D: null,
    timestampQuery: false,
  };
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) return none;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return none;
    const info = adapter.info;
    const label =
      [info?.vendor, info?.architecture, info?.device].filter(Boolean).join(' · ') || 'unknown';
    return {
      available: true,
      adapter: label,
      maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
      timestampQuery: adapter.features.has('timestamp-query'),
    };
  } catch {
    return none;
  }
}

/** Acquire a device with lost-device handling wired from the start. */
export async function acquireDevice(
  onLost?: (reason: string, message: string) => void,
): Promise<GPUDevice | null> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  void device.lost.then((info) => {
    onLost?.(info.reason ?? 'unknown', info.message);
  });
  return device;
}

export function probeWebGl2(): boolean {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(1, 1).getContext('webgl2') !== null;
    }
    if (typeof document !== 'undefined') {
      return document.createElement('canvas').getContext('webgl2') !== null;
    }
    return false;
  } catch {
    return false;
  }
}

export type RenderTier = 'T1-webgpu' | 'T2-webgl2' | 'T3-basic';

export function computeRenderTier(webgpuAvailable: boolean, webgl2Available: boolean): RenderTier {
  if (webgpuAvailable) return 'T1-webgpu';
  if (webgl2Available) return 'T2-webgl2';
  return 'T3-basic';
}
