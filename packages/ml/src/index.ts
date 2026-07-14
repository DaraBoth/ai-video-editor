export type { MlWorkerApi, MlWorkerDescription, WhisperBackend } from './ml.worker';

export function createMlWorker(): Worker {
  return new Worker(new URL('./ml.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ave-ml',
  });
}
