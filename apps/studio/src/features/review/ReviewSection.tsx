import { formatTimecode } from '@ave/core-timeline';
import { useState } from 'react';
import { useReview, type ReviewSuggestion } from './reviewStore';

function ScoreRing({ score }: { score: number }) {
  const hue = score >= 70 ? 'var(--ave-ok)' : score >= 45 ? 'var(--ave-warn)' : 'var(--ave-err)';
  return (
    <div className="score-ring" style={{ borderColor: hue }}>
      <strong>{score}</strong>
      <span className="dim">/100</span>
    </div>
  );
}

function DimensionBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="dim-row">
      <span className="dim-label">{label}</span>
      <div className="dim-track">
        <div className="dim-fill" style={{ width: `${value}%` }} />
      </div>
      <span className="dim dim-value">{value}</span>
    </div>
  );
}

function SuggestionCard({ suggestion }: { suggestion: ReviewSuggestion }) {
  const apply = useReview((s) => s.apply);
  const ignore = useReview((s) => s.ignore);
  const seekEvidence = useReview((s) => s.seekEvidence);
  const [expanded, setExpanded] = useState(false);

  const done = suggestion.status !== 'proposed';

  return (
    <div className={`suggestion${done ? ' suggestion-done' : ''}`}>
      <div className="suggestion-head">
        <span className={`chip chip-agent-${suggestion.agent}`}>{suggestion.agent}</span>
        <span className="suggestion-title">{suggestion.title}</span>
      </div>
      <div className="suggestion-meta dim">
        confidence {suggestion.confidence}% · {suggestion.impact}
      </div>

      {expanded && (
        <div className="suggestion-detail">
          <p>{suggestion.reasoning}</p>
          {suggestion.evidence.length > 0 && (
            <div className="evidence-list">
              {suggestion.evidence.map((e, i) => (
                <button key={i} className="evidence" onClick={() => seekEvidence(e)}>
                  ▸ {formatTimecode(e.startUs, { withMillis: false })}–
                  {formatTimecode(e.endUs, { withMillis: false })}
                  {e.quote ? ` — “${e.quote.slice(0, 60)}”` : ''}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="suggestion-actions">
        {suggestion.status === 'proposed' ? (
          <>
            {suggestion.commands ? (
              <button
                className="btn btn-small btn-primary"
                onClick={() => void apply(suggestion.id)}
              >
                Apply
              </button>
            ) : (
              <span className="chip" title="Informational — apply manually on the timeline">
                manual
              </span>
            )}
            <button className="btn btn-small" onClick={() => ignore(suggestion.id)}>
              Ignore
            </button>
          </>
        ) : (
          <span className={`chip ${suggestion.status === 'applied' ? 'chip-ok' : ''}`}>
            {suggestion.status}
          </span>
        )}
        <button className="btn btn-small" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Hide' : 'Explain'}
        </button>
      </div>
    </div>
  );
}

export function ReviewSection() {
  const plan = useReview((s) => s.plan);
  const running = useReview((s) => s.running);
  const error = useReview((s) => s.error);
  const generate = useReview((s) => s.generate);

  return (
    <section className="assistant-section">
      <div className="card-title-row">
        <h3>AI review</h3>
        <button
          className="btn btn-small btn-primary"
          disabled={running}
          onClick={() => void generate()}
        >
          {running ? 'Reviewing…' : plan ? 'Re-run review' : 'Run AI review'}
        </button>
      </div>

      {error && <p className="dim analysis-stage">⚠ {error}</p>}

      {plan && (
        <>
          <div className="review-summary">
            <ScoreRing score={plan.overallScore} />
            <div className="review-dims">
              <DimensionBar label="Hook" value={plan.dimensions.hook} />
              <DimensionBar label="Pacing" value={plan.dimensions.pacing} />
              <DimensionBar label="Clarity" value={plan.dimensions.clarity} />
              <DimensionBar label="Visuals" value={plan.dimensions.visualVariety} />
              <DimensionBar label="Audio" value={plan.dimensions.audioQuality} />
            </div>
          </div>
          <p className="dim review-text">
            {plan.summary}
            {!plan.cloudEnriched && ' '}
          </p>
          {plan.suggestions.length === 0 ? (
            <p className="dim">No actionable suggestions — nice edit.</p>
          ) : (
            plan.suggestions.map((s) => <SuggestionCard key={s.id} suggestion={s} />)
          )}
        </>
      )}
      {!plan && !running && (
        <p className="dim">
          Run Analyze on your footage first, then generate a review. Works fully offline; an
          OpenRouter key unlocks the full agent guild.
        </p>
      )}
    </section>
  );
}
