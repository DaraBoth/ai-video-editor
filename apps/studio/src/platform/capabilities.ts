/**
 * Main-thread capability detection (ARCHITECTURE.md §5 risk #3 tiers).
 * Worker-side answers (OPFS sync access, in-worker WebGPU, Whisper backend)
 * are merged in by the system store after worker boot — this module only
 * reports what the main thread can see.
 */
import { computeRenderTier, probeWebGl2, probeWebGpu, type RenderTier } from '@ave/gpu';
import {
  probeCodecMatrix,
  probeWebCodecs,
  type CodecMatrix,
  type WebCodecsSupport,
} from '@ave/media-engine';
import { getStorageEstimate, hasOpfs } from '@ave/storage';

export interface CapabilityReport {
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  webCodecs: WebCodecsSupport;
  codecs: CodecMatrix;
  webgpu: { available: boolean; adapter: string | null };
  webgl2: boolean;
  renderTier: RenderTier;
  offscreenCanvas: boolean;
  audioWorklet: boolean;
  opfs: boolean;
  storage: { quotaBytes: number | null; usageBytes: number | null; persisted: boolean | null };
  hardwareConcurrency: number;
  deviceMemoryGb: number | null;
}

export async function detectCapabilities(): Promise<CapabilityReport> {
  const [webgpu, codecs, storage] = await Promise.all([
    probeWebGpu(),
    probeCodecMatrix(),
    getStorageEstimate(),
  ]);
  const webgl2 = probeWebGl2();

  return {
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    webCodecs: probeWebCodecs(),
    codecs,
    webgpu: { available: webgpu.available, adapter: webgpu.adapter },
    webgl2,
    renderTier: computeRenderTier(webgpu.available, webgl2),
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    audioWorklet: typeof AudioWorkletNode !== 'undefined',
    opfs: hasOpfs(),
    storage: {
      quotaBytes: storage.quotaBytes,
      usageBytes: storage.usageBytes,
      persisted: storage.persisted,
    },
    hardwareConcurrency: navigator.hardwareConcurrency ?? 1,
    deviceMemoryGb: (navigator as { deviceMemory?: number }).deviceMemory ?? null,
  };
}

/** The features without which the editor cannot function at all. */
export function hardBlockers(report: CapabilityReport): string[] {
  const blockers: string[] = [];
  if (!report.opfs) blockers.push('Origin Private File System (OPFS)');
  if (!report.webCodecs.videoDecoder) blockers.push('WebCodecs VideoDecoder');
  if (!report.offscreenCanvas) blockers.push('OffscreenCanvas');
  return blockers;
}
