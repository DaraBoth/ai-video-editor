import { create } from 'zustand';

export type AppView = 'launcher' | 'editor';

export interface UiState {
  view: AppView;
  settingsOpen: boolean;
  setView(view: AppView): void;
  openSettings(): void;
  closeSettings(): void;
}

export const useUi = create<UiState>()((set) => ({
  view: 'launcher',
  settingsOpen: false,
  setView: (view) => set({ view }),
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
}));
