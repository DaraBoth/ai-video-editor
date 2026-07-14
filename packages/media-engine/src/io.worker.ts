/**
 * io.worker — OPFS I/O + demux lane (ARCHITECTURE.md §1.2).
 * Phase 2: boot/health + authoritative OPFS sync-access probe (worker-only API).
 * Phase 3 adds: streamed import, mp4box demux, keyframe indexing, thumbnails,
 * waveforms — all behind this same exposed API.
 */
import { getStorageEstimate, hasOpfs, probeOpfsSyncAccess } from '@ave/storage';
import { expose, type RpcEndpoint } from '@ave/workers-rpc';

export interface IoWorkerDescription {
  name: 'io';
  opfs: boolean;
  opfsSyncAccess: boolean;
  quotaBytes: number | null;
  usageBytes: number | null;
}

const api = {
  ping: () => 'pong' as const,

  describe: async (): Promise<IoWorkerDescription> => {
    const [syncAccess, estimate] = await Promise.all([probeOpfsSyncAccess(), getStorageEstimate()]);
    return {
      name: 'io',
      opfs: hasOpfs(),
      opfsSyncAccess: syncAccess,
      quotaBytes: estimate.quotaBytes,
      usageBytes: estimate.usageBytes,
    };
  },
};

export type IoWorkerApi = typeof api;

expose(api, self as unknown as RpcEndpoint);
