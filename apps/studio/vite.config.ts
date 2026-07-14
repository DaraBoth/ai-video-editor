import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { agentBridge } from './agentBridge.plugin';

/**
 * Cross-origin isolation (ARCHITECTURE.md §5 risk #1).
 * Single-user tool, no auth popups or third-party embeds → full `require-corp`
 * is safe and unlocks SharedArrayBuffer (multithreaded ffmpeg.wasm, the
 * glitch-free AudioWorklet ring buffer). Any wasm/model asset must be served
 * same-origin or carry CORP headers.
 *
 * NOTE for production hosting: these same two headers must be configured on
 * the host (e.g. _headers file / nginx). `vite preview` mirrors them here so
 * isolation is testable locally.
 */
const CROSS_ORIGIN_ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [react(), agentBridge()],
  worker: {
    format: 'es',
  },
  server: {
    headers: CROSS_ORIGIN_ISOLATION_HEADERS,
  },
  preview: {
    headers: CROSS_ORIGIN_ISOLATION_HEADERS,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
