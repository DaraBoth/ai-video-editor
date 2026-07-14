/**
 * The Agent Guild (§ "System Architecture"): editor, storyteller, and social
 * roles review the context pack in parallel; the director synthesizes scores
 * and curates. Only compact JSON ever reaches OpenRouter — never pixels.
 *
 * Cost discipline: role passes run on the cheap utility model; only the
 * director synthesis uses the strong model.
 */
import type { ChatMessage, OpenRouterClient } from './openrouter';

export interface ContextPackAsset {
  assetId: string;
  fileName: string;
  durationS: number;
  transcript: string;
  /** Sentence-ish lines with [start–end] second markers, quantized to 0.1 s. */
  timedLines: string[];
  silenceCount: number;
  silenceTotalS: number;
  wordsPerMinute: number;
}

export interface ContextPack {
  projectName: string;
  canvas: { width: number; height: number };
  timelineDurationS: number;
  clipCount: number;
  assets: ContextPackAsset[];
}

export interface RoleSuggestion {
  agent: 'editor' | 'storyteller' | 'social';
  category: 'hook' | 'pacing' | 'subtitle' | 'broll' | 'music' | 'thumbnail' | 'reframe';
  title: string;
  reasoning: string;
  confidence: number;
  impactMetric: 'retention' | 'watch-time' | 'engagement';
  impactEstimate: string;
  evidence: Array<{ assetId: string; startS: number; endS: number; quote?: string }>;
}

export interface DirectorVerdict {
  overallScore: number;
  dimensions: {
    hook: number;
    pacing: number;
    clarity: number;
    visualVariety: number;
    audioQuality: number;
  };
  summary: string;
  keepIndexes: number[];
}

export interface GuildResult {
  suggestions: RoleSuggestion[];
  verdict: DirectorVerdict;
}

const SUGGESTIONS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['suggestions'],
  properties: {
    suggestions: {
      type: 'array',
      maxItems: 4,
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'category',
          'title',
          'reasoning',
          'confidence',
          'impactMetric',
          'impactEstimate',
          'evidence',
        ],
        properties: {
          category: {
            type: 'string',
            enum: ['hook', 'pacing', 'subtitle', 'broll', 'music', 'thumbnail', 'reframe'],
          },
          title: { type: 'string' },
          reasoning: { type: 'string' },
          confidence: { type: 'number' },
          impactMetric: { type: 'string', enum: ['retention', 'watch-time', 'engagement'] },
          impactEstimate: { type: 'string' },
          evidence: {
            type: 'array',
            maxItems: 3,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['assetId', 'startS', 'endS'],
              properties: {
                assetId: { type: 'string' },
                startS: { type: 'number' },
                endS: { type: 'number' },
                quote: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
} as const;

const DIRECTOR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['overallScore', 'dimensions', 'summary', 'keepIndexes'],
  properties: {
    overallScore: { type: 'number' },
    dimensions: {
      type: 'object',
      additionalProperties: false,
      required: ['hook', 'pacing', 'clarity', 'visualVariety', 'audioQuality'],
      properties: {
        hook: { type: 'number' },
        pacing: { type: 'number' },
        clarity: { type: 'number' },
        visualVariety: { type: 'number' },
        audioQuality: { type: 'number' },
      },
    },
    summary: { type: 'string' },
    keepIndexes: { type: 'array', items: { type: 'number' } },
  },
} as const;

const ROLE_PROMPTS: Record<RoleSuggestion['agent'], string> = {
  editor: `You are a ruthless video editor for short-form social content. Review the material for pacing problems, dead sections, and cut opportunities. Silence removal is already handled elsewhere — focus on structural cuts, ordering, and rhythm. Confidence is 0-100. Evidence timestamps must come from the transcript timings.`,
  storyteller: `You are a story consultant for creator videos. Evaluate the hook (first 3 seconds), narrative arc, emotional peaks, and payoff. Suggest concrete hook rewrites or restructures, quoting the transcript. Confidence is 0-100.`,
  social: `You are a social media growth strategist. Evaluate this edit for TikTok/Reels/Shorts performance: caption moments, best 15-30s highlight window for a teaser cut, thumbnail/cover moments, and platform fit for the canvas aspect ratio. Confidence is 0-100.`,
};

function packMessage(pack: ContextPack): ChatMessage {
  return {
    role: 'user',
    content: `CONTEXT PACK (JSON):\n${JSON.stringify(pack)}\n\nRespond with your suggestions.`,
  };
}

async function runRole(
  client: OpenRouterClient,
  model: string,
  agent: RoleSuggestion['agent'],
  pack: ContextPack,
): Promise<RoleSuggestion[]> {
  try {
    const result = await client.chatJson<{ suggestions: Omit<RoleSuggestion, 'agent'>[] }>({
      model,
      messages: [{ role: 'system', content: ROLE_PROMPTS[agent] }, packMessage(pack)],
      maxTokens: 1400,
      jsonSchema: { name: `${agent}_suggestions`, schema: SUGGESTIONS_SCHEMA },
    });
    return (result.suggestions ?? []).map((s) => ({
      ...s,
      agent,
      confidence: Math.min(100, Math.max(0, Math.round(s.confidence))),
    }));
  } catch {
    return []; // one failed role never sinks the review
  }
}

// ---------------------------------------------------------------------------
// Video Editor Agent decisions (assembly order + highlight selection)
// ---------------------------------------------------------------------------

export interface ClipDigest {
  assetId: string;
  fileName: string;
  durationS: number;
  /** First ~20 words of the transcript (or '' when silent footage). */
  opening: string;
}

export interface AssemblyPlan {
  /** assetIds in narrative order. */
  order: string[];
  rationale: string;
}

/** Decide the narrative order for a folder of clips. */
export async function planAssembly(
  client: OpenRouterClient,
  model: string,
  clips: ClipDigest[],
): Promise<AssemblyPlan> {
  const result = await client.chatJson<{ order: string[]; rationale: string }>({
    model,
    maxTokens: 1200,
    messages: [
      {
        role: 'system',
        content: `You are a video editor assembling raw clips into one coherent video. Given clip digests (id, filename, duration, opening words), return "order": ALL the assetIds exactly once, sequenced for the best narrative flow (hook first, related topics grouped, natural ending last). Filenames often encode recording order — deviate only when the content clearly suggests a better structure. Also return a one-sentence rationale.`,
      },
      { role: 'user', content: JSON.stringify(clips) },
    ],
    jsonSchema: {
      name: 'assembly_plan',
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['order', 'rationale'],
        properties: {
          order: { type: 'array', items: { type: 'string' } },
          rationale: { type: 'string' },
        },
      },
    },
  });

  // Repair pass: the order must be a permutation of the inputs.
  const wanted = new Set(clips.map((c) => c.assetId));
  const order = result.order.filter((id) => wanted.delete(id));
  order.push(...wanted); // anything the model forgot goes at the end
  return { order, rationale: result.rationale };
}

export interface HighlightRequest {
  targetS: number;
  /** Timeline-time transcript lines: "[12.3–15.8] text". */
  lines: string[];
  instruction?: string;
}

export interface HighlightPlan {
  keep: Array<{ startS: number; endS: number; reason: string }>;
  rationale: string;
}

/** Pick the best timeline windows for a short cut (TikTok/Reels/Shorts). */
export async function pickHighlights(
  client: OpenRouterClient,
  model: string,
  request: HighlightRequest,
): Promise<HighlightPlan> {
  return client.chatJson<HighlightPlan>({
    model,
    maxTokens: 1200,
    messages: [
      {
        role: 'system',
        content: `You are a short-form video editor. From the timestamped transcript, choose the windows to KEEP for a ~${request.targetS}s cut (total kept time within ±20% of the target). Prioritize a strong hook for the first window, complete sentences (never cut mid-sentence — use the line boundaries), and a satisfying ending. 1-5 windows, chronological order, timestamps in seconds copied from the line markers.${request.instruction ? ` Additional instruction: ${request.instruction}` : ''}`,
      },
      { role: 'user', content: request.lines.join('\n') },
    ],
    jsonSchema: {
      name: 'highlight_plan',
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['keep', 'rationale'],
        properties: {
          keep: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['startS', 'endS', 'reason'],
              properties: {
                startS: { type: 'number' },
                endS: { type: 'number' },
                reason: { type: 'string' },
              },
            },
          },
          rationale: { type: 'string' },
        },
      },
    },
  });
}

export async function runGuild(
  client: OpenRouterClient,
  pack: ContextPack,
  models: { director: string; utility: string },
): Promise<GuildResult> {
  const roles: RoleSuggestion['agent'][] = ['editor', 'storyteller', 'social'];
  const suggestionLists = await Promise.all(
    roles.map((agent) => runRole(client, models.utility, agent, pack)),
  );
  const suggestions = suggestionLists.flat();

  const directorPrompt = `You are the Director — the final quality reviewer of a video edit. Score the material honestly (0-100 per dimension; be critical, 50 is average). Then curate the candidate suggestions: keepIndexes lists the array indexes (0-based) of suggestions worth showing a solo creator, deduplicated, max 6, best first.`;

  const verdict = await client.chatJson<DirectorVerdict>({
    model: models.director,
    messages: [
      { role: 'system', content: directorPrompt },
      packMessage(pack),
      {
        role: 'user',
        content: `CANDIDATE SUGGESTIONS (JSON):\n${JSON.stringify(suggestions)}`,
      },
    ],
    maxTokens: 900,
    jsonSchema: { name: 'director_verdict', schema: DIRECTOR_SCHEMA },
  });

  const kept = verdict.keepIndexes
    .filter((i) => Number.isInteger(i) && i >= 0 && i < suggestions.length)
    .slice(0, 6)
    .map((i) => suggestions[i]!);

  return {
    suggestions: kept.length > 0 ? kept : suggestions.slice(0, 6),
    verdict: {
      ...verdict,
      overallScore: Math.min(100, Math.max(0, Math.round(verdict.overallScore))),
    },
  };
}
