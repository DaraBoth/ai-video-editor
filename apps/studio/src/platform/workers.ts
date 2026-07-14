/**
 * Worker fleet bootstrap. Spawns one of each lane, wraps them in typed RPC
 * proxies, and health-checks them. Workers are singletons for the tab's
 * lifetime; $close only on teardown (tests/HMR).
 */
import { createAgentsWorker, type AgentsWorkerApi } from '@ave/agents';
import {
  createIoWorker,
  createRenderWorker,
  type IoWorkerApi,
  type IoWorkerEvents,
  type RenderWorkerApi,
} from '@ave/media-engine';
import { createMlWorker, type MlWorkerApi, type MlWorkerEvents } from '@ave/ml';
import { wrap, type Remote, type RpcEndpoint } from '@ave/workers-rpc';

export interface WorkerFleet {
  io: Remote<IoWorkerApi, IoWorkerEvents>;
  render: Remote<RenderWorkerApi>;
  ml: Remote<MlWorkerApi, MlWorkerEvents>;
  agents: Remote<AgentsWorkerApi>;
}

export type WorkerName = keyof WorkerFleet;

export const WORKER_NAMES: WorkerName[] = ['io', 'render', 'ml', 'agents'];

let fleet: WorkerFleet | null = null;

export function getWorkerFleet(): WorkerFleet {
  if (!fleet) {
    fleet = {
      io: wrap<IoWorkerApi, IoWorkerEvents>(createIoWorker() as unknown as RpcEndpoint),
      render: wrap<RenderWorkerApi>(createRenderWorker() as unknown as RpcEndpoint),
      ml: wrap<MlWorkerApi, MlWorkerEvents>(createMlWorker() as unknown as RpcEndpoint),
      agents: wrap<AgentsWorkerApi>(createAgentsWorker() as unknown as RpcEndpoint),
    };
  }
  return fleet;
}

export function disposeWorkerFleet(): void {
  if (!fleet) return;
  for (const name of WORKER_NAMES) fleet[name].$close();
  fleet = null;
}

const PING_TIMEOUT_MS = 10_000;

export async function pingWorker(name: WorkerName): Promise<boolean> {
  const worker = getWorkerFleet()[name];
  try {
    const result = await Promise.race([
      worker.ping(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`${name} worker ping timed out`)), PING_TIMEOUT_MS),
      ),
    ]);
    return result === 'pong';
  } catch {
    return false;
  }
}
