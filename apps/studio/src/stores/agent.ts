/**
 * Video Editor Agent progress — what the user watches while the agent works.
 * Fed by the Auto Edit pipeline and the Claude Code bridge alike.
 */
import { create } from 'zustand';

export interface AgentLogEntry {
  at: number;
  message: string;
}

export interface AgentState {
  running: boolean;
  step: string;
  current: number;
  total: number;
  log: AgentLogEntry[];
  error: string | null;
  begin(step: string): void;
  progress(step: string, current: number, total: number): void;
  note(message: string): void;
  finish(message: string): void;
  fail(message: string): void;
  reset(): void;
}

export const useAgent = create<AgentState>()((set) => ({
  running: false,
  step: '',
  current: 0,
  total: 0,
  log: [],
  error: null,

  begin: (step) =>
    set({ running: true, step, current: 0, total: 0, error: null }),
  progress: (step, current, total) => set({ running: true, step, current, total }),
  note: (message) =>
    set((s) => ({ log: [...s.log.slice(-49), { at: Date.now(), message }] })),
  finish: (message) =>
    set((s) => ({
      running: false,
      step: 'done',
      log: [...s.log.slice(-49), { at: Date.now(), message }],
    })),
  fail: (message) =>
    set((s) => ({
      running: false,
      step: 'error',
      error: message,
      log: [...s.log.slice(-49), { at: Date.now(), message: `⚠ ${message}` }],
    })),
  reset: () => set({ running: false, step: '', current: 0, total: 0, log: [], error: null }),
}));
