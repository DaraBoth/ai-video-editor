/**
 * System store — capability report + worker fleet health, populated once at
 * app boot. The launcher renders this so tier/fallback status is always
 * honest and visible (ARCHITECTURE.md §5 risk #3: "tier surfaced honestly").
 */
import { type AgentsWorkerDescription } from '@ave/agents';
import { type IoWorkerDescription, type RenderWorkerDescription } from '@ave/media-engine';
import { type MlWorkerDescription } from '@ave/ml';
import { create } from 'zustand';
import { detectCapabilities, hardBlockers, type CapabilityReport } from '../platform/capabilities';
import { getWorkerFleet, WORKER_NAMES, type WorkerName } from '../platform/workers';
import { useSettings } from './settings';

export type WorkerStatus = 'booting' | 'ready' | 'failed';

export interface WorkerDescriptions {
  io: IoWorkerDescription | null;
  render: RenderWorkerDescription | null;
  ml: MlWorkerDescription | null;
  agents: AgentsWorkerDescription | null;
}

export interface SystemState {
  bootPhase: 'idle' | 'detecting' | 'starting-workers' | 'ready' | 'blocked';
  report: CapabilityReport | null;
  blockers: string[];
  workerStatus: Record<WorkerName, WorkerStatus>;
  workers: WorkerDescriptions;
  boot(): Promise<void>;
}

export const useSystem = create<SystemState>()((set, get) => ({
  bootPhase: 'idle',
  report: null,
  blockers: [],
  workerStatus: { io: 'booting', render: 'booting', ml: 'booting', agents: 'booting' },
  workers: { io: null, render: null, ml: null, agents: null },

  boot: async () => {
    if (get().bootPhase !== 'idle') return;

    set({ bootPhase: 'detecting' });
    const report = await detectCapabilities();
    const blockers = hardBlockers(report);
    if (blockers.length > 0) {
      set({ report, blockers, bootPhase: 'blocked' });
      return;
    }
    set({ report, blockers: [], bootPhase: 'starting-workers' });

    const fleet = getWorkerFleet();

    await Promise.all(
      WORKER_NAMES.map(async (name) => {
        try {
          const description = await fleet[name].describe();
          set((state) => ({
            workers: { ...state.workers, [name]: description },
            workerStatus: { ...state.workerStatus, [name]: 'ready' },
          }));
        } catch (err) {
          console.error(`[boot] ${name} worker failed`, err);
          set((state) => ({
            workerStatus: { ...state.workerStatus, [name]: 'failed' },
          }));
        }
      }),
    );

    // Push stored API keys into the agents worker (memory only).
    const { openrouterApiKey, falApiKey } = useSettings.getState();
    if (openrouterApiKey || falApiKey) {
      await fleet.agents.configure({ openrouterApiKey, falApiKey }).catch(() => false);
    }

    set({ bootPhase: 'ready' });
  },
}));
