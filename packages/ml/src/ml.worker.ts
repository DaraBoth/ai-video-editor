/**
 * ml.worker — local inference lane (ARCHITECTURE.md §1.2).
 * Whisper transcription + silence detection on 16 kHz mono PCM shipped in by
 * the main thread (zero-copy transfer). Never touches the network except to
 * stream model weights from the HF hub on first use.
 */
import { probeWebGpu } from '@ave/gpu';
import { expose, type RpcEndpoint } from '@ave/workers-rpc';
import { detectSilenceRanges, type SilenceOptions, type SilenceRange } from './silence';
import { getAsr, transcribePcm, type TranscriptResult, type WhisperSize } from './whisper';

/**
 * Minimal valid wasm module using a SIMD instruction (v128.const + drop).
 * WebAssembly.validate returns false on engines without SIMD support.
 */
const WASM_SIMD_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x04, 0x01, 0x60, 0x00, 0x00, 0x03, 0x02,
  0x01, 0x00, 0x0a, 0x1e, 0x01, 0x1c, 0x00, 0xfd, 0x0c, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1a, 0x0b,
]);

export type WhisperBackend = 'webgpu' | 'wasm-simd' | 'wasm';

export interface MlWorkerDescription {
  name: 'ml';
  webgpu: boolean;
  wasmSimd: boolean;
  sharedArrayBuffer: boolean;
  hardwareConcurrency: number;
  plannedWhisperBackend: WhisperBackend;
}

export interface MlProgressEvent {
  jobId: string;
  pct: number;
  message: string;
}

export interface MlWorkerEvents extends Record<string, unknown> {
  progress: MlProgressEvent;
}

let emitProgress: (event: MlProgressEvent) => void = () => undefined;
let webgpuAvailable: boolean | null = null;

async function device(): Promise<'webgpu' | 'wasm'> {
  if (webgpuAvailable === null) webgpuAvailable = (await probeWebGpu()).available;
  return webgpuAvailable ? 'webgpu' : 'wasm';
}

const api = {
  ping: () => 'pong' as const,

  describe: async (): Promise<MlWorkerDescription> => {
    const webgpu = await probeWebGpu();
    const wasmSimd = WebAssembly.validate(WASM_SIMD_PROBE);
    const backend: WhisperBackend = webgpu.available ? 'webgpu' : wasmSimd ? 'wasm-simd' : 'wasm';
    return {
      name: 'ml',
      webgpu: webgpu.available,
      wasmSimd,
      sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
      hardwareConcurrency: navigator.hardwareConcurrency ?? 1,
      plannedWhisperBackend: backend,
    };
  },

  /** Pre-fetch model weights so the first transcription doesn't stall. */
  preloadWhisper: async (payload: { model: WhisperSize; jobId: string }): Promise<boolean> => {
    try {
      await getAsr(payload.model, await device(), (p) =>
        emitProgress({ jobId: payload.jobId, pct: p.pct, message: p.message }),
      );
      return true;
    } catch {
      return false;
    }
  },

  transcribe: async (payload: {
    pcm: Float32Array;
    model: WhisperSize;
    jobId: string;
  }): Promise<TranscriptResult> => {
    const asr = await getAsr(payload.model, await device(), (p) =>
      emitProgress({ jobId: payload.jobId, pct: Math.round(p.pct * 0.6), message: p.message }),
    );
    emitProgress({ jobId: payload.jobId, pct: 65, message: 'transcribing…' });
    const result = await transcribePcm(asr, payload.pcm);
    emitProgress({ jobId: payload.jobId, pct: 100, message: 'done' });
    return result;
  },

  detectSilence: (payload: {
    pcm: Float32Array;
    sampleRate: number;
    options?: SilenceOptions;
  }): SilenceRange[] => detectSilenceRanges(payload.pcm, payload.sampleRate, payload.options),
};

export type MlWorkerApi = typeof api;

const handle = expose<MlWorkerApi, MlWorkerEvents>(api, self as unknown as RpcEndpoint);
emitProgress = (event) => handle.emit('progress', event);
