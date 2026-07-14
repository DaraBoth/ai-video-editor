/**
 * Local settings — API keys and model preferences. Personal single-user tool:
 * keys persist in localStorage on this machine only and are pushed into
 * agents.worker memory at boot / on change (never sent anywhere except the
 * provider they belong to).
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface SettingsState {
  openrouterApiKey: string;
  falApiKey: string;
  /** Strong model for Director synthesis / final review. */
  directorModel: string;
  /** Cheap model for extraction and bulk annotation passes. */
  utilityModel: string;
  whisperModel: 'tiny' | 'base' | 'small';
  update(patch: Partial<Omit<SettingsState, 'update'>>): void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      openrouterApiKey: '',
      falApiKey: '',
      directorModel: 'anthropic/claude-sonnet-4.5',
      utilityModel: 'google/gemini-2.5-flash',
      whisperModel: 'base',
      update: (patch) => set(patch),
    }),
    {
      name: 'ave.settings.v1',
      partialize: ({ update: _update, ...rest }) => rest,
    },
  ),
);
