import { newId } from '@ave/core-timeline';
import {
  createExportWorker,
  type ExportResult,
  type ExportWorkerApi,
  type ExportWorkerEvents,
} from '@ave/media-engine';
import { readFileBlob } from '@ave/storage';
import { transfer, wrap, type RpcEndpoint } from '@ave/workers-rpc';
import { useState } from 'react';
import { useProject } from '../../stores/project';
import { useTransport } from '../../stores/transport';
import { renderTimelineAudio } from './renderTimelineAudio';

interface BitratePreset {
  key: string;
  label: string;
  bitrate: number;
}

const BITRATE_PRESETS: BitratePreset[] = [
  {
    key: 'social-hq',
    label: 'Social HQ — 10 Mbps (TikTok/Reels/Shorts/YouTube)',
    bitrate: 10_000_000,
  },
  { key: 'standard', label: 'Standard — 6 Mbps (smaller file)', bitrate: 6_000_000 },
  { key: 'max', label: 'Maximum — 16 Mbps (archival)', bitrate: 16_000_000 },
];

interface ExportUiState {
  running: boolean;
  pct: number;
  message: string;
  error: string | null;
  result: (ExportResult & { url: string; downloadName: string }) | null;
}

const idle: ExportUiState = { running: false, pct: 0, message: '', error: null, result: null };

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useProject((s) => s.project);
  const [presetKey, setPresetKey] = useState(BITRATE_PRESETS[0]!.key);
  const [state, setState] = useState<ExportUiState>(idle);

  if (!project) return null;

  const start = async () => {
    setState({ ...idle, running: true, message: 'preparing' });
    useTransport.getState().pause();

    const worker = createExportWorker();
    const remote = wrap<ExportWorkerApi, ExportWorkerEvents>(worker as unknown as RpcEndpoint);
    const jobId = newId('job');
    remote.$on('progress', (p) => {
      if (p.jobId === jobId) {
        setState((s) => ({ ...s, pct: p.pct, message: p.message }));
      }
    });

    try {
      setState((s) => ({ ...s, message: 'mixing audio' }));
      const audio = await renderTimelineAudio(project);

      const preset = BITRATE_PRESETS.find((p) => p.key === presetKey) ?? BITRATE_PRESETS[0]!;
      const safeName = `${project.name.replaceAll(/[^\w\- ]/g, '').trim() || 'export'}-${Date.now()}`;

      const request = {
        project,
        jobId,
        fileName: safeName,
        videoBitrate: preset.bitrate,
        audio,
      };
      const result = await remote.exportVideo(
        audio ? transfer(request, [audio.left.buffer, audio.right.buffer]) : request,
      );

      const blob = await readFileBlob(result.path);
      if (!blob) throw new Error('export finished but the output file is missing');
      const url = URL.createObjectURL(blob);
      setState({
        running: false,
        pct: 100,
        message: 'done',
        error: null,
        result: { ...result, url, downloadName: `${safeName}.mp4` },
      });
    } catch (err) {
      setState({
        ...idle,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      remote.$close();
    }
  };

  return (
    <div className="modal-backdrop" onClick={state.running ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="card-title-row">
          <h2>Export video</h2>
          {!state.running && (
            <button className="btn" onClick={onClose}>
              Close
            </button>
          )}
        </div>

        <p className="dim">
          {project.settings.width}×{project.settings.height} ·{' '}
          {Math.round((project.settings.fps.num / project.settings.fps.den) * 100) / 100} fps ·
          H.264 + AAC · rendered entirely on this machine, no watermark.
        </p>

        <label className="field">
          <span>Quality</span>
          <select
            value={presetKey}
            disabled={state.running}
            onChange={(e) => setPresetKey(e.target.value)}
          >
            {BITRATE_PRESETS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </label>

        {state.running && (
          <div className="export-progress">
            <div className="progress progress-wide">
              <div className="progress-bar" style={{ width: `${state.pct}%` }} />
            </div>
            <span className="dim">{state.message}</span>
          </div>
        )}

        {state.error && (
          <p className="analysis-stage" style={{ color: 'var(--ave-err)' }}>
            ⚠ {state.error}
          </p>
        )}

        {state.result && (
          <div className="export-done">
            <p>
              ✅ {(state.result.byteSize / 1024 / 1024).toFixed(1)} MB ·{' '}
              {state.result.durationS.toFixed(1)}s
            </p>
            <a
              className="btn btn-primary"
              href={state.result.url}
              download={state.result.downloadName}
            >
              ⬇ Save {state.result.downloadName}
            </a>
          </div>
        )}

        {!state.result && (
          <div className="modal-footer">
            <button
              className="btn btn-primary"
              disabled={state.running}
              onClick={() => void start()}
            >
              {state.running ? 'Exporting…' : 'Start export'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
