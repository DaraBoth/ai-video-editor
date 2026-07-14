/**
 * Transport — play/pause/seek. The AudioEngine's hardware clock is authoritative;
 * the render.worker gets epoch messages + periodic clockSync corrections, and
 * the UI playhead updates via a rAF loop reading the same clock.
 */
import { projectDurationUs } from '@ave/core-timeline';
import { create } from 'zustand';
import { audioEngine } from '../features/preview/audioEngine';
import { getWorkerFleet } from '../platform/workers';
import { useProject } from './project';

const CLOCK_SYNC_INTERVAL_MS = 250;

interface TransportState {
  playing: boolean;
  playheadUs: number;
  play(): Promise<void>;
  pause(): void;
  seek(playheadUs: number): void;
  togglePlay(): Promise<void>;
}

let rafHandle = 0;
let syncTimer: ReturnType<typeof setInterval> | null = null;

function stopLoops(): void {
  cancelAnimationFrame(rafHandle);
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
}

export const useTransport = create<TransportState>()((set, get) => ({
  playing: false,
  playheadUs: 0,

  play: async () => {
    const project = useProject.getState().project;
    if (!project || get().playing) return;
    const durationUs = projectDurationUs(project);
    const from = get().playheadUs >= durationUs ? 0 : get().playheadUs;

    set({ playing: true, playheadUs: from });
    await audioEngine.play(project, from);
    void getWorkerFleet().render.play({ playheadUs: from });

    const uiLoop = () => {
      if (!get().playing) return;
      const now = audioEngine.playheadUs();
      const currentProject = useProject.getState().project;
      const end = currentProject ? projectDurationUs(currentProject) : 0;
      if (end > 0 && now >= end) {
        get().pause();
        get().seek(end);
        return;
      }
      set({ playheadUs: now });
      rafHandle = requestAnimationFrame(uiLoop);
    };
    rafHandle = requestAnimationFrame(uiLoop);

    syncTimer = setInterval(() => {
      if (get().playing) {
        void getWorkerFleet().render.clockSync({ playheadUs: audioEngine.playheadUs() });
      }
    }, CLOCK_SYNC_INTERVAL_MS);
  },

  pause: () => {
    if (!get().playing) return;
    const at = audioEngine.playheadUs();
    stopLoops();
    audioEngine.pause();
    set({ playing: false, playheadUs: at });
    void getWorkerFleet().render.pause({ playheadUs: at });
  },

  seek: (playheadUs) => {
    const clamped = Math.max(0, Math.round(playheadUs));
    const wasPlaying = get().playing;
    if (wasPlaying) {
      // Restart audio scheduling from the new position.
      stopLoops();
      audioEngine.pause();
      set({ playing: false, playheadUs: clamped });
      void getWorkerFleet().render.seek({ playheadUs: clamped });
      void get().play();
    } else {
      set({ playheadUs: clamped });
      void getWorkerFleet().render.seek({ playheadUs: clamped });
    }
  },

  togglePlay: async () => {
    if (get().playing) get().pause();
    else await get().play();
  },
}));
