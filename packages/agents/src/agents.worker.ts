/**
 * agents.worker — agent-guild lane (ARCHITECTURE.md §1.2).
 * Phase 2: boot/health + runtime key configuration (keys live in the main
 * thread's settings store; the worker holds them in memory only).
 * Phase 7 adds: the guild orchestrator (director/editor/storyteller/social),
 * context-pack builder, suggestion compiler.
 */
import { expose, type RpcEndpoint } from '@ave/workers-rpc';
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
};

export type AgentsWorkerApi = typeof api;

expose(api, self as unknown as RpcEndpoint);
