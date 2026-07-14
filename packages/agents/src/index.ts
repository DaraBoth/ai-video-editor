export * from './guild';
export * from './openrouter';
export type { AgentsWorkerApi, AgentsWorkerDescription, ChatAction } from './agents.worker';

export function createAgentsWorker(): Worker {
  return new Worker(new URL('./agents.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ave-agents',
  });
}
