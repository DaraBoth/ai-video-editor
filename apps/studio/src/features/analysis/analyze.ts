/**
 * Analysis orchestration: PCM → ml.worker (silence + Whisper) → OPFS artifacts
 * (§3.5) → asset.analysis status commands. Results are the raw material for
 * captions (Phase 6) and the agent guild (Phase 7).
 */
import { newId, type Asset } from '@ave/core-timeline';
import type { SilenceRange, TranscriptResult } from '@ave/ml';
import { opfsPaths, readJson, writeJson } from '@ave/storage';
import { transfer } from '@ave/workers-rpc';
import { getWorkerFleet } from '../../platform/workers';
import { useAgent } from '../../stores/agent';
import { useProject } from '../../stores/project';
import { useSettings } from '../../stores/settings';
import { extractPcm16kMono, PCM_SAMPLE_RATE } from './pcm';

export interface AnalysisArtifacts {
  transcript: TranscriptResult | null;
  silence: SilenceRange[] | null;
}

async function setStatus(assetId: string, kind: string, status: 'running' | 'done' | 'failed') {
  await useProject
    .getState()
    .dispatch(`Analysis ${kind}: ${status}`, [
      { type: 'asset.setAnalysis', payload: { assetId, kind, status } },
    ]);
}

/** Runs silence detection + transcription for one asset; idempotent per kind. */
export async function analyzeAsset(
  asset: Asset,
  onStage?: (stage: string) => void,
): Promise<AnalysisArtifacts | null> {
  const project = useProject.getState().project;
  if (!project || !asset.media.audio) return null;
  const projectId = project.id;

  onStage?.('extracting audio');
  const pcm = await extractPcm16kMono(asset.opfs.original);
  if (!pcm) {
    await setStatus(asset.id, 'transcript', 'failed');
    return null;
  }

  const ml = getWorkerFleet().ml;

  // Silence first — cheap, instant value. PCM is COPIED here (not transferred)
  // because Whisper needs it afterwards.
  onStage?.('detecting silence');
  await setStatus(asset.id, 'silence', 'running');
  let silence: SilenceRange[] | null = null;
  try {
    silence = await ml.detectSilence({ pcm, sampleRate: PCM_SAMPLE_RATE });
    await writeJson(opfsPaths.analysis(projectId, asset.id, 'silence'), silence);
    await setStatus(asset.id, 'silence', 'done');
  } catch {
    await setStatus(asset.id, 'silence', 'failed');
  }

  onStage?.('transcribing (model may download on first run)');
  await setStatus(asset.id, 'transcript', 'running');
  let transcript: TranscriptResult | null = null;
  try {
    const model = useSettings.getState().whisperModel;
    transcript = await ml.transcribe(transfer({ pcm, model, jobId: newId('job') }, [pcm.buffer]));
    await writeJson(opfsPaths.analysis(projectId, asset.id, 'transcript'), transcript);
    await setStatus(asset.id, 'transcript', 'done');
  } catch (err) {
    console.error('[analysis] transcription failed', err);
    const message = err instanceof Error ? err.message : String(err);
    useAgent.getState().note(`⚠ transcribe ${asset.fileName}: ${message}`);
    await setStatus(asset.id, 'transcript', 'failed');
  }

  return { transcript, silence };
}

export async function loadTranscript(
  projectId: string,
  assetId: string,
): Promise<TranscriptResult | null> {
  return readJson<TranscriptResult>(opfsPaths.analysis(projectId, assetId, 'transcript'));
}

export async function loadSilence(
  projectId: string,
  assetId: string,
): Promise<SilenceRange[] | null> {
  return readJson<SilenceRange[]>(opfsPaths.analysis(projectId, assetId, 'silence'));
}
