/**
 * AI Review orchestration (§ "AI Review Screen").
 *
 * Local-first: the cut-silence suggestion and heuristic scores are computed
 * on-device and work with zero API keys. When an OpenRouter key is configured,
 * the agent guild (editor/storyteller/social + director) enriches the plan.
 * Every applicable suggestion carries pre-compiled commands validated against
 * the reducer; Apply dispatches them as one undoable batch with agent origin.
 */
import {
  compileSilenceCuts,
  newId,
  projectDurationUs,
  type MediaClip,
  type Project,
} from '@ave/core-timeline';
import type { ContextPack, RoleSuggestion } from '@ave/agents';
import {
  groupWordsIntoCaptions,
  totalSilenceUs,
  type SilenceRange,
  type TranscriptResult,
} from '@ave/ml';
import { create } from 'zustand';
import { getWorkerFleet } from '../../platform/workers';
import { useProject, type PendingCommand } from '../../stores/project';
import { useSettings } from '../../stores/settings';
import { useTransport } from '../../stores/transport';
import { loadSilence, loadTranscript } from '../analysis/analyze';

export interface ReviewEvidence {
  assetId: string;
  startUs: number;
  endUs: number;
  quote?: string;
}

export interface ReviewSuggestion {
  id: string;
  agent: 'director' | 'editor' | 'storyteller' | 'social';
  category: string;
  title: string;
  reasoning: string;
  confidence: number;
  impact: string;
  evidence: ReviewEvidence[];
  /** Pre-compiled commands; null = informational (manual action). */
  commands: PendingCommand[] | null;
  baseVersion: number;
  status: 'proposed' | 'applied' | 'ignored' | 'stale';
}

export interface ReviewPlan {
  overallScore: number;
  dimensions: {
    hook: number;
    pacing: number;
    clarity: number;
    visualVariety: number;
    audioQuality: number;
  };
  summary: string;
  cloudEnriched: boolean;
  suggestions: ReviewSuggestion[];
}

interface ReviewState {
  plan: ReviewPlan | null;
  running: boolean;
  error: string | null;
  generate(): Promise<void>;
  apply(suggestionId: string): Promise<void>;
  ignore(suggestionId: string): void;
  seekEvidence(evidence: ReviewEvidence): void;
  clear(): void;
}

interface AssetArtifacts {
  assetId: string;
  fileName: string;
  durationUs: number;
  transcript: TranscriptResult | null;
  silence: SilenceRange[] | null;
}

async function collectArtifacts(project: Project): Promise<AssetArtifacts[]> {
  const out: AssetArtifacts[] = [];
  for (const asset of Object.values(project.assets)) {
    if (!asset.media.audio) continue;
    const [transcript, silence] = await Promise.all([
      asset.analysis.transcript === 'done' ? loadTranscript(project.id, asset.id) : null,
      asset.analysis.silence === 'done' ? loadSilence(project.id, asset.id) : null,
    ]);
    if (transcript || silence) {
      out.push({
        assetId: asset.id,
        fileName: asset.fileName,
        durationUs: asset.media.durationUs,
        transcript,
        silence,
      });
    }
  }
  return out;
}

function buildLocalSuggestions(project: Project, artifacts: AssetArtifacts[]): ReviewSuggestion[] {
  const suggestions: ReviewSuggestion[] = [];
  for (const art of artifacts) {
    if (!art.silence || art.silence.length === 0) continue;
    const plan = compileSilenceCuts(project, art.assetId, art.silence);
    if (plan.cutCount === 0) continue;
    const removedS = (plan.removedUs / 1_000_000).toFixed(1);
    suggestions.push({
      id: newId('sug'),
      agent: 'editor',
      category: 'cut-silence',
      title: `Remove ${plan.cutCount} pauses in ${art.fileName} (−${removedS}s)`,
      reasoning: `${art.silence.length} silent stretches were detected locally. ${plan.cutCount} of them map onto your timeline; cutting them removes ${removedS}s of dead air without touching a word of speech. Cuts are frame-snapped and rejoin seamlessly.`,
      confidence: 95,
      impact: `≈ +${Math.min(12, Math.max(2, Math.round(plan.removedUs / projectDurationUs(project) / 0.01)))}% watch-through (dead-air density reduction)`,
      evidence: art.silence.slice(0, 5).map((s) => ({
        assetId: art.assetId,
        startUs: s.startUs,
        endUs: s.endUs,
      })),
      commands: plan.commands,
      baseVersion: project.version,
      status: 'proposed',
    });
  }
  return suggestions;
}

function heuristicPlan(
  project: Project,
  artifacts: AssetArtifacts[],
): Omit<ReviewPlan, 'suggestions' | 'cloudEnriched'> {
  const durationUs = Math.max(1, projectDurationUs(project));
  const silenceUs = artifacts.reduce(
    (sum, a) => sum + (a.silence ? totalSilenceUs(a.silence) : 0),
    0,
  );
  const words = artifacts.reduce((sum, a) => sum + (a.transcript?.words.length ?? 0), 0);
  const silenceRatio = Math.min(1, silenceUs / durationUs);
  const wpm = words > 0 ? words / (durationUs / 60_000_000) : 0;

  const pacing = Math.round(Math.max(20, Math.min(90, 90 - silenceRatio * 220)));
  const clarity =
    wpm === 0 ? 50 : Math.round(Math.max(30, Math.min(85, 85 - Math.abs(wpm - 150) * 0.4)));
  const hook = 55;
  const visualVariety = project.timeline.tracks.some(
    (t) => t.kind === 'video' && t.clips.length > 3,
  )
    ? 60
    : 45;
  const audioQuality = silenceRatio > 0.25 ? 45 : 65;
  const overall = Math.round(
    hook * 0.25 + pacing * 0.3 + clarity * 0.2 + visualVariety * 0.15 + audioQuality * 0.1,
  );

  return {
    overallScore: overall,
    dimensions: { hook, pacing, clarity, visualVariety, audioQuality },
    summary:
      words === 0
        ? 'Local heuristics only — run Analyze on your footage for a deeper review, and add an OpenRouter key in Settings for the full agent guild.'
        : `Local heuristic review: ${(silenceUs / 1_000_000).toFixed(1)}s of silence across the timeline (${Math.round(silenceRatio * 100)}%), ${Math.round(wpm)} words/min speech rate. Add an OpenRouter key in Settings for hook, story and platform analysis.`,
  };
}

function buildContextPack(project: Project, artifacts: AssetArtifacts[]): ContextPack {
  return {
    projectName: project.name,
    canvas: { width: project.settings.width, height: project.settings.height },
    timelineDurationS: Math.round(projectDurationUs(project) / 100_000) / 10,
    clipCount: project.timeline.tracks.reduce((n, t) => n + t.clips.length, 0),
    assets: artifacts.map((art) => {
      const words = art.transcript?.words ?? [];
      const lines = groupWordsIntoCaptions(words, {
        maxChars: 90,
        maxDurationUs: 8_000_000,
        maxGapUs: 1_200_000,
      }).map(
        (g) =>
          `[${(g.startUs / 1_000_000).toFixed(1)}–${(g.endUs / 1_000_000).toFixed(1)}] ${g.text}`,
      );
      const durationMin = Math.max(art.durationUs / 60_000_000, 0.01);
      return {
        assetId: art.assetId,
        fileName: art.fileName,
        durationS: Math.round(art.durationUs / 100_000) / 10,
        transcript: (art.transcript?.text ?? '').slice(0, 4000),
        timedLines: lines.slice(0, 120),
        silenceCount: art.silence?.length ?? 0,
        silenceTotalS: Math.round((art.silence ? totalSilenceUs(art.silence) : 0) / 100_000) / 10,
        wordsPerMinute: Math.round(words.length / durationMin),
      };
    }),
  };
}

function assetTimeToTimelineUs(project: Project, evidence: ReviewEvidence): number | null {
  for (const track of project.timeline.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.kind !== 'media' || clip.assetId !== evidence.assetId) continue;
      const c = clip as MediaClip;
      const speed = c.speed.num / c.speed.den;
      const sourceEnd = c.sourceInUs + Math.round(c.durationUs * speed);
      if (evidence.startUs >= c.sourceInUs && evidence.startUs < sourceEnd) {
        return c.timelineInUs + Math.round((evidence.startUs - c.sourceInUs) / speed);
      }
    }
  }
  return null;
}

export const useReview = create<ReviewState>()((set, get) => ({
  plan: null,
  running: false,
  error: null,

  generate: async () => {
    const project = useProject.getState().project;
    if (!project || get().running) return;
    set({ running: true, error: null });

    try {
      const artifacts = await collectArtifacts(project);
      const localSuggestions = buildLocalSuggestions(project, artifacts);
      const base = heuristicPlan(project, artifacts);

      let plan: ReviewPlan = { ...base, cloudEnriched: false, suggestions: localSuggestions };

      const { openrouterApiKey, directorModel, utilityModel } = useSettings.getState();
      if (openrouterApiKey && artifacts.some((a) => a.transcript)) {
        try {
          const result = await getWorkerFleet().agents.generatePlan({
            pack: buildContextPack(project, artifacts),
            models: { director: directorModel, utility: utilityModel },
          });
          const cloudSuggestions: ReviewSuggestion[] = result.suggestions.map(
            (s: RoleSuggestion) => ({
              id: newId('sug'),
              agent: s.agent,
              category: s.category,
              title: s.title,
              reasoning: s.reasoning,
              confidence: s.confidence,
              impact: `${s.impactEstimate} (${s.impactMetric})`,
              evidence: s.evidence.map((e) => ({
                assetId: e.assetId,
                startUs: Math.round(e.startS * 1_000_000),
                endUs: Math.round(e.endS * 1_000_000),
                quote: e.quote,
              })),
              commands: null,
              baseVersion: project.version,
              status: 'proposed',
            }),
          );
          plan = {
            overallScore: result.verdict.overallScore,
            dimensions: result.verdict.dimensions,
            summary: result.verdict.summary,
            cloudEnriched: true,
            suggestions: [...localSuggestions, ...cloudSuggestions],
          };
        } catch (err) {
          plan.summary += ` (Cloud review unavailable: ${err instanceof Error ? err.message : 'error'})`;
        }
      }

      set({ plan, running: false });
    } catch (err) {
      set({ running: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  apply: async (suggestionId) => {
    const { plan } = get();
    const project = useProject.getState().project;
    if (!plan || !project) return;
    const suggestion = plan.suggestions.find((s) => s.id === suggestionId);
    if (!suggestion || !suggestion.commands || suggestion.status !== 'proposed') return;

    let commands = suggestion.commands;
    // Staleness (§3.4): the timeline moved on — rebase cut-silence by recompiling.
    if (suggestion.baseVersion !== project.version) {
      if (suggestion.category === 'cut-silence' && suggestion.evidence.length > 0) {
        const assetId = suggestion.evidence[0]!.assetId;
        const silence = await loadSilence(project.id, assetId);
        if (!silence) return markStatus(set, suggestionId, 'stale');
        const recompiled = compileSilenceCuts(project, assetId, silence);
        if (recompiled.cutCount === 0) return markStatus(set, suggestionId, 'stale');
        commands = recompiled.commands;
      } else {
        return markStatus(set, suggestionId, 'stale');
      }
    }

    const ok = await useProject.getState().dispatch(suggestion.title, commands, {
      kind: 'agent',
      agent: suggestion.agent,
      suggestionId: suggestion.id,
    });
    markStatus(set, suggestionId, ok ? 'applied' : 'stale');
  },

  ignore: (suggestionId) => markStatus(set, suggestionId, 'ignored'),

  seekEvidence: (evidence) => {
    const project = useProject.getState().project;
    if (!project) return;
    const timelineUs = assetTimeToTimelineUs(project, evidence);
    if (timelineUs !== null) useTransport.getState().seek(timelineUs);
  },

  clear: () => set({ plan: null, error: null }),
}));

function markStatus(
  set: (fn: (state: ReviewState) => Partial<ReviewState>) => void,
  suggestionId: string,
  status: ReviewSuggestion['status'],
): void {
  set((state) => ({
    plan: state.plan
      ? {
          ...state.plan,
          suggestions: state.plan.suggestions.map((s) =>
            s.id === suggestionId ? { ...s, status } : s,
          ),
        }
      : null,
  }));
}
