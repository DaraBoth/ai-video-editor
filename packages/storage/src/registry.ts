/**
 * Project registry — the launcher's project list (registry.json at OPFS root).
 * Small queryable metadata only; project documents live in projects/{id}/.
 */
import { readJson, writeJson } from './opfs';

const REGISTRY_PATH = 'registry.json';

export interface ProjectRegistryEntry {
  id: string;
  name: string;
  createdAt: number;
  modifiedAt: number;
  width: number;
  height: number;
}

interface RegistryFile {
  projects: ProjectRegistryEntry[];
}

export async function readRegistry(): Promise<ProjectRegistryEntry[]> {
  const file = await readJson<RegistryFile>(REGISTRY_PATH);
  const projects = file?.projects ?? [];
  return [...projects].sort((a, b) => b.modifiedAt - a.modifiedAt);
}

export async function upsertRegistryEntry(entry: ProjectRegistryEntry): Promise<void> {
  const projects = await readRegistry();
  const index = projects.findIndex((p) => p.id === entry.id);
  if (index === -1) projects.push(entry);
  else projects[index] = entry;
  await writeJson(REGISTRY_PATH, { projects } satisfies RegistryFile);
}

export async function removeRegistryEntry(projectId: string): Promise<void> {
  const projects = (await readRegistry()).filter((p) => p.id !== projectId);
  await writeJson(REGISTRY_PATH, { projects } satisfies RegistryFile);
}
