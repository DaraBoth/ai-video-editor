/**
 * agents.worker — agent-guild lane (ARCHITECTURE.md §1.2).
 * Phase 2: boot/health + runtime key configuration (keys live in the main
 * thread's settings store; the worker holds them in memory only).
 * Phase 7 adds: the guild orchestrator (director/editor/storyteller/social),
 * context-pack builder, suggestion compiler.
 */
import { expose, type RpcEndpoint } from '@ave/workers-rpc';
import {
  pickHighlights,
  planAssembly,
  runGuild,
  type AssemblyPlan,
  type ClipDigest,
  type ContextPack,
  type GuildResult,
  type HighlightPlan,
  type HighlightRequest,
} from './guild';
import { createOpenRouterClient, type OpenRouterClient } from './openrouter';

export interface AgentsWorkerDescription {
  name: 'agents';
  online: boolean;
  configured: boolean;
}

interface AgentsWorkerState {
  client: OpenRouterClient | null;
  falApiKey: string | null;
}

const state: AgentsWorkerState = { client: null, falApiKey: null };

const api = {
  ping: () => 'pong' as const,

  describe: (): AgentsWorkerDescription => ({
    name: 'agents',
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    configured: state.client !== null,
  }),

  /** Push (updated) API keys from the settings store. Never persisted here. */
  configure: (keys: { openrouterApiKey: string; falApiKey: string }): boolean => {
    state.client = keys.openrouterApiKey
      ? createOpenRouterClient({ apiKey: keys.openrouterApiKey, appName: 'AVE Studio' })
      : null;
    state.falApiKey = keys.falApiKey || null;
    return state.client !== null;
  },

  /** Full guild pass. Requires configure() with an OpenRouter key first. */
  generatePlan: async (payload: {
    pack: ContextPack;
    models: { director: string; utility: string };
  }): Promise<GuildResult> => {
    if (!state.client) {
      throw new Error('OpenRouter key not configured — add it in Settings');
    }
    return runGuild(state.client, payload.pack, payload.models);
  },

  /** Narrative ordering for auto-assembly. */
  planAssembly: async (payload: { clips: ClipDigest[]; model: string }): Promise<AssemblyPlan> => {
    if (!state.client) throw new Error('OpenRouter key not configured — add it in Settings');
    return planAssembly(state.client, payload.model, payload.clips);
  },

  /** Best-N-seconds window selection for short cuts. */
  pickHighlights: async (payload: {
    request: HighlightRequest;
    model: string;
  }): Promise<HighlightPlan> => {
    if (!state.client) throw new Error('OpenRouter key not configured — add it in Settings');
    return pickHighlights(state.client, payload.model, payload.request);
  },

  /** NL chat → one of the app's executable intents + a short reply. */
  chatCommand: async (payload: {
    message: string;
    projectSummary: string;
    model: string;
  }): Promise<{ reply: string; action: ChatAction }> => {
    if (!state.client) {
      throw new Error('OpenRouter key not configured — add it in Settings');
    }
    const result = await state.client.chatJson<{ reply: string; action: ChatAction }>({
      model: payload.model,
      maxTokens: 400,
      messages: [
        {
          role: 'system',
          content: `You are the chat brain of a local video editor. You can trigger exactly these actions: "remove-silences" (cut all detected pauses), "auto-captions" (generate subtitle clips from the transcript), "run-review" (generate the AI review), "undo", or "none" (just answer). Choose the single best action for the user's request and reply in one or two friendly sentences describing what you did or advising them. If the request needs manual timeline work, action is "none" and the reply explains how to do it.`,
        },
        { role: 'user', content: `PROJECT: ${payload.projectSummary}\n\nUSER: ${payload.message}` },
      ],
      jsonSchema: {
        name: 'chat_action',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['reply', 'action'],
          properties: {
            reply: { type: 'string' },
            action: {
              type: 'string',
              enum: ['remove-silences', 'auto-captions', 'run-review', 'undo', 'none'],
            },
          },
        },
      },
    });
    return result;
  },
};

export type ChatAction = 'remove-silences' | 'auto-captions' | 'run-review' | 'undo' | 'none';

export type AgentsWorkerApi = typeof api;

expose(api, self as unknown as RpcEndpoint);
