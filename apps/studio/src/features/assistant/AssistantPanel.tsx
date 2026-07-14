import type { Asset } from '@ave/core-timeline';
import { useState } from 'react';
import { useProject } from '../../stores/project';
import { analyzeAsset } from '../analysis/analyze';
import { AgentCard } from '../agent/AgentCard';
import { generateCaptionsForAsset } from '../captions/generateCaptions';
import { ChatSection } from '../chat/ChatSection';
import { ReviewSection } from '../review/ReviewSection';

function StatusChip({ label, status }: { label: string; status: string | undefined }) {
  const cls =
    status === 'done'
      ? 'chip chip-ok'
      : status === 'running'
        ? 'chip chip-warn'
        : status === 'failed'
          ? 'chip chip-err'
          : 'chip';
  return (
    <span className={cls}>
      {label}
      {status === 'running' ? '…' : ''}
    </span>
  );
}

function AssetAnalysisRow({ asset }: { asset: Asset }) {
  const [stage, setStage] = useState<string | null>(null);
  const [captionCount, setCaptionCount] = useState<number | null>(null);

  const transcriptStatus = asset.analysis.transcript;
  const busy = stage !== null || transcriptStatus === 'running';

  const onAnalyze = async () => {
    setStage('starting');
    try {
      await analyzeAsset(asset, setStage);
    } finally {
      setStage(null);
    }
  };

  const onCaptions = async () => {
    setStage('placing captions');
    try {
      setCaptionCount(await generateCaptionsForAsset(asset.id));
    } finally {
      setStage(null);
    }
  };

  return (
    <div className="analysis-row">
      <div className="analysis-head">
        <span className="asset-name">{asset.fileName}</span>
        <span className="chips">
          <StatusChip label="silence" status={asset.analysis.silence} />
          <StatusChip label="transcript" status={transcriptStatus} />
        </span>
      </div>
      {stage && <p className="dim analysis-stage">{stage}…</p>}
      {captionCount !== null && (
        <p className="dim analysis-stage">
          {captionCount > 0 ? `added ${captionCount} caption clips` : 'no captions to add'}
        </p>
      )}
      <div className="analysis-actions">
        <button className="btn btn-small" disabled={busy} onClick={() => void onAnalyze()}>
          {transcriptStatus === 'done' ? 'Re-analyze' : 'Analyze'}
        </button>
        <button
          className="btn btn-small"
          disabled={busy || transcriptStatus !== 'done'}
          title={transcriptStatus !== 'done' ? 'Run Analyze first' : 'Generate subtitle clips'}
          onClick={() => void onCaptions()}
        >
          Auto captions
        </button>
      </div>
    </div>
  );
}

export function AssistantPanel() {
  const project = useProject((s) => s.project);
  if (!project) return null;

  const analyzable = Object.values(project.assets).filter((a) => a.media.audio);

  return (
    <div className="assistant">
      <AgentCard />
      <section className="assistant-section">
        <h3>Local analysis</h3>
        {analyzable.length === 0 ? (
          <p className="dim">Import a video with audio to unlock transcription and captions.</p>
        ) : (
          analyzable.map((asset) => <AssetAnalysisRow key={asset.id} asset={asset} />)
        )}
      </section>
      <ReviewSection />
      <ChatSection />
    </div>
  );
}
