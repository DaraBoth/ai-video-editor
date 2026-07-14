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
import {
  forgetStorageRoot,
  isDirectoryPickerSupported,
  pickStorageFolder,
  reconnectStorageRoot,
  restoreStorageRoot,
} from '../platform/storageRoot';
import { getWorkerFleet, WORKER_NAMES, type WorkerName } from '../platform/workers';
import { useSettings } from './settings';

export type WorkerStatus = 'booting' | 'ready' | 'failed';

export interface WorkerDescriptions {
  io: IoWorkerDescription | null;
  render: RenderWorkerDescription | null;
  ml: MlWorkerDescription | null;
  agents: AgentsWorkerDescription | null;
}

export interface StorageLocation {
  kind: 'opfs' | 'local';
  folderName: string | null;
  /** Persisted folder exists but needs a user-gesture permission grant. */
  needsReconnect: boolean;
  pickerSupported: boolean;
}

export interface SystemState {
  bootPhase: 'idle' | 'detecting' | 'starting-workers' | 'ready' | 'blocked';
  report: CapabilityReport | null;
  blockers: string[];
  workerStatus: Record<WorkerName, WorkerStatus>;
  workers: WorkerDescriptions;
  storage: StorageLocation;
  /** Bumped whenever the storage root changes — project lists re-read on it. */
  storageVersion: number;
  boot(): Promise<void>;
  chooseStorageFolder(): Promise<void>;
  reconnectStorage(): Promise<void>;
  useBrowserStorage(): Promise<void>;
}

export const useSystem = create<SystemState>()((set, get) => ({
  bootPhase: 'idle',
  report: null,
  blockers: [],
  workerStatus: { io: 'booting', render: 'booting', ml: 'booting', agents: 'booting' },
  workers: { io: null, render: null, ml: null, agents: null },
  storage: { kind: 'opfs', folderName: null, needsReconnect: false, pickerSupported: true },
  storageVersion: 0,

  chooseStorageFolder: async () => {
    const folderName = await pickStorageFolder();
    if (folderName) {
      set((s) => ({
        storage: { ...s.storage, kind: 'local', folderName, needsReconnect: false },
        storageVersion: s.storageVersion + 1,
      }));
    }
  },

  reconnectStorage: async () => {
    if (await reconnectStorageRoot()) {
      set((s) => ({
        storage: { ...s.storage, kind: 'local', needsReconnect: false },
        storageVersion: s.storageVersion + 1,
      }));
    }
  },

  useBrowserStorage: async () => {
    await forgetStorageRoot();
    set((s) => ({
      storage: { ...s.storage, kind: 'opfs', folderName: null, needsReconnect: false },
      storageVersion: s.storageVersion + 1,
    }));
  },

  boot: async () => {
    if (get().bootPhase !== 'idle') return;

    // Exempt this origin's storage from eviction under disk pressure —
    // losing the IndexedDB folder handle silently reverts the app to OPFS.
    void navigator.storage?.persist?.().catch(() => undefined);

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

    // Restore the user's storage folder (needs workers up to receive the root).
    try {
      const restored = await restoreStorageRoot();
      set((s) => ({
        storage: {
          kind: restored && restored.permission === 'granted' ? 'local' : 'opfs',
          folderName: restored?.folderName ?? null,
          needsReconnect: restored?.permission === 'prompt',
          pickerSupported: isDirectoryPickerSupported(),
        },
        storageVersion: s.storageVersion + 1,
      }));
    } catch {
      set((s) => ({
        storage: { ...s.storage, pickerSupported: isDirectoryPickerSupported() },
      }));
    }

    set({ bootPhase: 'ready' });
  },
}));
