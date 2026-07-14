/**
 * Headless export runner — shared by the Export dialog and the agent bridge.
 * Spawns a fresh export.worker, streams progress, returns the OPFS/local path.
 */
import { newId } from '@ave/core-timeline';
import {
  createExportWorker,
  type ExportResult,
  type ExportWorkerApi,
  type ExportWorkerEvents,
} from '@ave/media-engine';
import { transfer, wrap, type RpcEndpoint } from '@ave/workers-rpc';
import { getCurrentRootHandle } from '../../platform/storageRoot';
import { useProject } from '../../stores/project';
import { useTransport } from '../../stores/transport';
import { encodeTimelineAudioAac } from './renderTimelineAudio';

export interface RunExportOptions {
  videoBitrate: number;
  onProgress?: (pct: number, message: string) => void;
}

export interface RunExportResult extends ExportResult {
  downloadName: string;
}

export async function runExport(options: RunExportOptions): Promise<RunExportResult> {
  const project = useProject.getState().project;
  if (!project) throw new Error('no project open');

  useTransport.getState().pause();

  const worker = createExportWorker();
  const remote = wrap<ExportWorkerApi, ExportWorkerEvents>(worker as unknown as RpcEndpoint);
  const jobId = newId('job');
  remote.$on('progress', (p) => {
    if (p.jobId === jobId) options.onProgress?.(p.pct, p.message);
  });

  try {
    options.onProgress?.(1, 'mixing + encoding audio');
    const audio = await encodeTimelineAudioAac(project, (fraction) =>
      options.onProgress?.(1 + Math.round(fraction * 4), `audio ${Math.round(fraction * 100)}%`),
    );

    const safeName = `${project.name.replaceAll(/[^\w\- ]/g, '').trim() || 'export'}-${Date.now()}`;
    const request = {
      project,
      jobId,
      fileName: safeName,
      videoBitrate: options.videoBitrate,
      audio,
      storageRoot: getCurrentRootHandle(),
    };
    const transfers = audio ? audio.chunks.map((c) => c.data) : [];
    const result = await remote.exportVideo(
      transfers.length > 0 ? transfer(request, transfers) : request,
    );
    return { ...result, downloadName: `${safeName}.mp4` };
  } finally {
    remote.$close();
  }
}
