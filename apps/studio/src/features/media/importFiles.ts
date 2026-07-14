/**
 * Import orchestration: File → io.worker pipeline → asset.register command.
 * Sequential on purpose — imports are I/O + decode heavy; parallel imports
 * would fight over the disk and the hardware decoder.
 */
import { newId } from '@ave/core-timeline';
import { getWorkerFleet } from '../../platform/workers';
import { useJobs } from '../../stores/jobs';
import { useProject } from '../../stores/project';

export async function importFiles(files: Iterable<File>): Promise<void> {
  const project = useProject.getState().project;
  if (!project) return;

  for (const file of files) {
    const assetId = newId('ast');
    const jobId = newId('job');
    try {
      const asset = await getWorkerFleet().io.importAsset({
        projectId: project.id,
        assetId,
        jobId,
        file,
      });
      await useProject
        .getState()
        .dispatch(`Import ${file.name}`, [{ type: 'asset.register', payload: { asset } }]);
    } catch (err) {
      useJobs.getState().fail(jobId, file.name, err instanceof Error ? err.message : String(err));
    }
  }
}
