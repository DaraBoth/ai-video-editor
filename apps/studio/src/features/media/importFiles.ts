/**
 * Import orchestration: File → io.worker pipeline → asset.register command.
 * Sequential on purpose — imports are I/O + decode heavy; parallel imports
 * would fight over the disk and the hardware decoder.
 */
import { newId } from '@ave/core-timeline';
import { getWorkerFleet } from '../../platform/workers';
import { useJobs } from '../../stores/jobs';
import { useProject } from '../../stores/project';

export interface ImportFilesOptions {
  onEach?: (done: number, total: number, fileName: string) => void;
}

/** Returns the assetIds that imported successfully. */
export async function importFiles(
  files: Iterable<File>,
  options: ImportFilesOptions = {},
): Promise<string[]> {
  const project = useProject.getState().project;
  if (!project) return [];

  const list = [...files];
  const imported: string[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const file = list[i]!;
    options.onEach?.(i + 1, list.length, file.name);
    const assetId = newId('ast');
    const jobId = newId('job');
    try {
      const asset = await getWorkerFleet().io.importAsset({
        projectId: project.id,
        assetId,
        jobId,
        file,
      });
      const ok = await useProject
        .getState()
        .dispatch(`Import ${file.name}`, [{ type: 'asset.register', payload: { asset } }]);
      if (ok) imported.push(assetId);
    } catch (err) {
      useJobs.getState().fail(jobId, file.name, err instanceof Error ? err.message : String(err));
    }
  }
  return imported;
}
