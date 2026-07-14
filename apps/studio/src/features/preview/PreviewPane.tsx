import { formatTimecode, projectDurationUs } from '@ave/core-timeline';
import { transfer } from '@ave/workers-rpc';
import { useEffect, useRef } from 'react';
import { getWorkerFleet } from '../../platform/workers';
import { useProject } from '../../stores/project';
import { useTransport } from '../../stores/transport';
import { audioEngine } from './audioEngine';

let canvasTransferred = false;

export function PreviewPane() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const project = useProject((s) => s.project);
  const playing = useTransport((s) => s.playing);
  const playheadUs = useTransport((s) => s.playheadUs);
  const togglePlay = useTransport((s) => s.togglePlay);
  const seek = useTransport((s) => s.seek);

  // Hand the canvas to render.worker exactly once for the app's lifetime.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || canvasTransferred) return;
    canvasTransferred = true;
    const offscreen = canvas.transferControlToOffscreen();
    void getWorkerFleet().render.setCanvas(transfer({ canvas: offscreen }, [offscreen]));
  }, []);

  // Keep the worker's copy of the document in sync with every edit.
  useEffect(() => {
    void getWorkerFleet().render.setProject(project);
    if (project) audioEngine.warm(project);
  }, [project]);

  // Space bar toggles playback.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      )
        return;
      e.preventDefault();
      void togglePlay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay]);

  const durationUs = project ? projectDurationUs(project) : 0;

  return (
    <div className="preview">
      <div className="preview-stage">
        <canvas
          ref={canvasRef}
          className="preview-canvas"
          width={project?.settings.width ?? 1080}
          height={project?.settings.height ?? 1920}
        />
      </div>
      <div className="transport">
        <button
          className="btn transport-play"
          onClick={() => void togglePlay()}
          disabled={durationUs === 0}
          title="Space"
        >
          {playing ? '⏸' : '▶'}
        </button>
        <span className="transport-time">
          {formatTimecode(Math.min(playheadUs, durationUs))}
          <span className="dim"> / {formatTimecode(durationUs)}</span>
        </span>
        <input
          className="transport-scrub"
          type="range"
          min={0}
          max={Math.max(1, durationUs)}
          step={1000}
          value={Math.min(playheadUs, durationUs)}
          disabled={durationUs === 0}
          onChange={(e) => seek(Number(e.target.value))}
        />
      </div>
    </div>
  );
}
