export * from './captions';
export * from './silence';
export type { TranscribedWord, TranscriptResult, WhisperSize } from './whisper';
export type {
  MlProgressEvent,
  MlWorkerApi,
  MlWorkerDescription,
  MlWorkerEvents,
  WhisperBackend,
} from './ml.worker';

export function createMlWorker(): Worker {
  return new Worker(new URL('./ml.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ave-ml',
  });
}
