export * from './openrouter';
export type { AgentsWorkerApi, AgentsWorkerDescription } from './agents.worker';

export function createAgentsWorker(): Worker {
  return new Worker(new URL('./agents.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ave-agents',
  });
}
