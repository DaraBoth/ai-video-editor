/**
 * io.worker — OPFS I/O + demux lane (ARCHITECTURE.md §1.2).
 * Owns all project persistence (snapshots + ops.log) and the import pipeline.
 * Import progress streams to the main thread via 'job' events.
 */
import {
  CommandEnvelopeSchema,
  ProjectSchema,
  type CommandEnvelope,
  type Project,
} from '@ave/core-timeline';
import {
  appendLines,
  getDirHandle,
  getStorageEstimate,
  getStorageRootKind,
  hasOpfs,
  opfsPaths,
  probeOpfsSyncAccess,
  readJson,
  readRegistry,
  requestPersistence,
  setStorageRoot,
  upsertRegistryEntry,
  writeJson,
  type ProjectRegistryEntry,
} from '@ave/storage';
import { expose, type RpcEndpoint } from '@ave/workers-rpc';
import { runImport, type ImportJobEvent, type ImportRequest } from './import/importer';

export interface IoWorkerDescription {
  name: 'io';
  opfs: boolean;
  opfsSyncAccess: boolean;
  quotaBytes: number | null;
  usageBytes: number | null;
}

export interface IoWorkerEvents extends Record<string, unknown> {
  job: ImportJobEvent;
}

let emitJob: (event: ImportJobEvent) => void = () => undefined;

async function registryEntryFor(
  project: Project,
  createdAt?: number,
): Promise<ProjectRegistryEntry> {
  const existing = (await readRegistry()).find((p) => p.id === project.id);
  return {
    id: project.id,
    name: project.name,
    createdAt: existing?.createdAt ?? createdAt ?? Date.now(),
    modifiedAt: Date.now(),
    width: project.settings.width,
    height: project.settings.height,
  };
}

const api = {
  ping: () => 'pong' as const,

  /** Switch the storage root (user-picked local folder, or null for OPFS). */
  setRoot: (payload: { root: FileSystemDirectoryHandle | null }): boolean => {
    setStorageRoot(payload.root);
    return getStorageRootKind() === 'local';
  },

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

  listProjects: (): Promise<ProjectRegistryEntry[]> => readRegistry(),

  createProject: async (project: Project): Promise<void> => {
    ProjectSchema.parse(project);
    // Precious tier: ask the browser not to evict our data (§2.3).
    await requestPersistence();
    await getDirHandle(opfsPaths.projectDir(project.id), { create: true });
    await writeJson(opfsPaths.projectManifest(project.id), project);
    await upsertRegistryEntry(await registryEntryFor(project));
  },

  loadProject: async (projectId: string): Promise<Project | null> => {
    const raw = await readJson<unknown>(opfsPaths.projectManifest(projectId));
    if (!raw) return null;
    const parsed = ProjectSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  },

  /** Snapshot write — atomic replace; registry modifiedAt refreshed. */
  saveSnapshot: async (project: Project): Promise<void> => {
    ProjectSchema.parse(project);
    await writeJson(opfsPaths.projectManifest(project.id), project);
    await upsertRegistryEntry(await registryEntryFor(project));
  },

  /** Durable command journal — fsync'd append before the UI confirms (§2.3). */
  appendOps: async (projectId: string, commands: CommandEnvelope[]): Promise<void> => {
    for (const command of commands) CommandEnvelopeSchema.parse(command);
    await appendLines(
      opfsPaths.opsLog(projectId),
      commands.map((c) => JSON.stringify(c)),
    );
  },

  importAsset: (request: ImportRequest) => runImport(request, (event) => emitJob(event)),
};

export type IoWorkerApi = typeof api;

const handle = expose<IoWorkerApi, IoWorkerEvents>(api, self as unknown as RpcEndpoint);
emitJob = (event) => handle.emit('job', event);
