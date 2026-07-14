/**
 * Background job tracker — import (and later analysis/export) progress,
 * fed by worker 'job' events.
 */
import { create } from 'zustand';
import { getWorkerFleet } from '../platform/workers';

export interface JobEntry {
  jobId: string;
  assetId: string;
  fileName: string;
  phase: string;
  pct: number;
  message?: string;
}

interface JobsState {
  jobs: Record<string, JobEntry>;
  upsert(entry: JobEntry): void;
  fail(jobId: string, fileName: string, message: string): void;
  dismiss(jobId: string): void;
}

export const useJobs = create<JobsState>()((set) => ({
  jobs: {},
  upsert: (entry) =>
    set((state) => ({
      jobs: { ...state.jobs, [entry.jobId]: entry },
    })),
  fail: (jobId, fileName, message) =>
    set((state) => ({
      jobs: {
        ...state.jobs,
        [jobId]: { jobId, assetId: '', fileName, phase: 'error', pct: 100, message },
      },
    })),
  dismiss: (jobId) =>
    set((state) => {
      const jobs = { ...state.jobs };
      delete jobs[jobId];
      return { jobs };
    }),
}));

let subscribed = false;

/** Wire worker job events into the store. Idempotent; call once at boot. */
export function initJobEvents(): void {
  if (subscribed) return;
  subscribed = true;
  getWorkerFleet().io.$on('job', (event) => {
    useJobs.getState().upsert(event);
    if (event.phase === 'done') {
      // Completed imports linger briefly, then clear themselves.
      setTimeout(() => useJobs.getState().dismiss(event.jobId), 4000);
    }
  });
  getWorkerFleet().ml.$on('progress', (event) => {
    useJobs.getState().upsert({
      jobId: event.jobId,
      assetId: '',
      fileName: 'Whisper model',
      phase: event.message,
      pct: event.pct,
    });
    if (event.pct >= 100) {
      setTimeout(() => useJobs.getState().dismiss(event.jobId), 2500);
    }
  });
}
