/**
 * ml.worker — local inference lane (ARCHITECTURE.md §1.2).
 * Phase 2: boot/health + backend probes (WebGPU-in-worker, wasm SIMD/threads)
 * so the UI can show which Whisper backend will run.
 * Phase 6 adds: Transformers.js Whisper pipeline, VAD/silence detection,
 * annotation emission.
 */
import { probeWebGpu } from '@ave/gpu';
import { expose, type RpcEndpoint } from '@ave/workers-rpc';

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
};

export type MlWorkerApi = typeof api;

expose(api, self as unknown as RpcEndpoint);
