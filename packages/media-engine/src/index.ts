export * from './codecs';
export type { IoWorkerApi, IoWorkerDescription } from './io.worker';
export type { RenderWorkerApi, RenderWorkerDescription } from './render.worker';

/** Worker factories — Vite bundles these entries as module workers. */
export function createIoWorker(): Worker {
  return new Worker(new URL('./io.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ave-io',
  });
}

export function createRenderWorker(): Worker {
  return new Worker(new URL('./render.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ave-render',
  });
}
