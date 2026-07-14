export * from './codecs';
export * from './demux/mp4Demuxer';
export * from './demux/videoMeta';
export type {
  EncodedAudioTrack,
  ExportProgressEvent,
  ExportRequest,
  ExportResult,
  ExportWorkerApi,
  ExportWorkerEvents,
} from './export.worker';
export type { ImportJobEvent, ImportPhase, ImportRequest } from './import/importer';
export type { IoWorkerApi, IoWorkerDescription, IoWorkerEvents } from './io.worker';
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

export function createExportWorker(): Worker {
  return new Worker(new URL('./export.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ave-export',
  });
}
