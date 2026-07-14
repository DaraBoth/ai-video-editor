/**
 * Project store — holds the open Project document and enforces the command
 * discipline: every mutation flows through buildCommand → reducer → ops.log →
 * snapshot. Undo/redo keeps prior immutable document references (structural
 * sharing makes this cheap) and restores them with a snapshot write.
 */
import {
  applyCommand,
  newId,
  ProjectSchema,
  type CommandEnvelope,
  type CommandOrigin,
  type CommandPayload,
  type CommandType,
  type Project,
} from '@ave/core-timeline';
import { create } from 'zustand';
import { getWorkerFleet } from '../platform/workers';

export interface AspectPreset {
  key: string;
  label: string;
  width: number;
  height: number;
}

export const ASPECT_PRESETS: AspectPreset[] = [
  { key: 'vertical', label: '9:16 — TikTok / Reels / Shorts', width: 1080, height: 1920 },
  { key: 'landscape', label: '16:9 — YouTube', width: 1920, height: 1080 },
  { key: 'square', label: '1:1 — Square', width: 1080, height: 1080 },
];

export interface PendingCommand<T extends CommandType = CommandType> {
  type: T;
  payload: CommandPayload<T>;
}

interface UndoEntry {
  label: string;
  before: Project;
  after: Project;
}

export interface ProjectState {
  project: Project | null;
  busy: boolean;
  error: string | null;
  undoStack: UndoEntry[];
  redoStack: UndoEntry[];

  createProject(name: string, preset: AspectPreset): Promise<Project>;
  openProject(projectId: string): Promise<boolean>;
  closeProject(): void;
  /** Apply a batch atomically (one undo step). Throws nothing; sets error. */
  dispatch(label: string, commands: PendingCommand[], origin?: CommandOrigin): Promise<boolean>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  clearError(): void;
}

function buildEnvelopes(
  project: Project,
  commands: PendingCommand[],
  origin: CommandOrigin,
): CommandEnvelope[] {
  return commands.map((command, index) => ({
    id: newId('cmd'),
    type: command.type,
    payload: command.payload,
    origin,
    baseVersion: project.version + index,
    ts: Date.now(),
  }));
}

async function persist(project: Project): Promise<void> {
  await getWorkerFleet().io.saveSnapshot(project);
}

export const useProject = create<ProjectState>()((set, get) => ({
  project: null,
  busy: false,
  error: null,
  undoStack: [],
  redoStack: [],

  createProject: async (name, preset) => {
    const project: Project = ProjectSchema.parse({
      schemaVersion: 1,
      id: newId('prj'),
      name: name.trim() || 'Untitled',
      version: 0,
      settings: {
        width: preset.width,
        height: preset.height,
        fps: { num: 30, den: 1 },
        sampleRate: 48000,
        background: '#000000',
      },
      assets: {},
      timeline: {
        tracks: [
          {
            id: newId('trk'),
            kind: 'subtitle',
            name: 'Captions',
            muted: false,
            locked: false,
            clips: [],
          },
          { id: newId('trk'), kind: 'video', name: 'V1', muted: false, locked: false, clips: [] },
          { id: newId('trk'), kind: 'audio', name: 'A1', muted: false, locked: false, clips: [] },
        ],
      },
    } satisfies Project);

    await getWorkerFleet().io.createProject(project);
    set({ project, undoStack: [], redoStack: [], error: null });
    return project;
  },

  openProject: async (projectId) => {
    set({ busy: true, error: null });
    try {
      const project = await getWorkerFleet().io.loadProject(projectId);
      if (!project) {
        set({ busy: false, error: `project ${projectId} not found or corrupted` });
        return false;
      }
      set({ project, busy: false, undoStack: [], redoStack: [] });
      return true;
    } catch (err) {
      set({ busy: false, error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  closeProject: () => set({ project: null, undoStack: [], redoStack: [], error: null }),

  dispatch: async (label, commands, origin = { kind: 'user' }) => {
    const before = get().project;
    if (!before || commands.length === 0) return false;

    try {
      const envelopes = buildEnvelopes(before, commands, origin);
      const after = envelopes.reduce(applyCommand, before);

      // Journal first (durability), then commit to memory, then snapshot.
      await getWorkerFleet().io.appendOps(before.id, envelopes);
      set((state) => ({
        project: after,
        undoStack: [...state.undoStack.slice(-99), { label, before, after }],
        redoStack: [],
        error: null,
      }));
      await persist(after);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  undo: async () => {
    const { undoStack } = get();
    const entry = undoStack.at(-1);
    if (!entry) return;
    set((state) => ({
      project: entry.before,
      undoStack: state.undoStack.slice(0, -1),
      redoStack: [...state.redoStack, entry],
    }));
    await persist(entry.before);
  },

  redo: async () => {
    const { redoStack } = get();
    const entry = redoStack.at(-1);
    if (!entry) return;
    set((state) => ({
      project: entry.after,
      redoStack: state.redoStack.slice(0, -1),
      undoStack: [...state.undoStack, entry],
    }));
    await persist(entry.after);
  },

  clearError: () => set({ error: null }),
}));
