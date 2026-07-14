/**
 * Minimal typed OpenRouter client (chat completions).
 * Cost discipline lives here: JSON-only payloads, model-tier routing decided
 * by the caller, no retries without caps. The agent guild (Phase 7) is the
 * only consumer.
 */

const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

export interface OpenRouterConfig {
  apiKey: string;
  baseUrl?: string;
  /** Sent as HTTP-Referer/X-Title per OpenRouter attribution conventions. */
  appName?: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** Ask for a strict-JSON response (structured outputs). */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
}

export interface ChatResult {
  content: string;
  model: string;
  usage: { promptTokens: number; completionTokens: number } | null;
}

export class OpenRouterError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(`OpenRouter ${status}: ${message}`);
    this.name = 'OpenRouterError';
  }
}

interface RawCompletion {
  model?: string;
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

export interface OpenRouterClient {
  chat(request: ChatRequest): Promise<ChatResult>;
  /** chat() + JSON.parse with a clear error on malformed model output. */
  chatJson<T>(request: ChatRequest): Promise<T>;
}

export function createOpenRouterClient(config: OpenRouterConfig): OpenRouterClient {
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URL;

  async function chat(request: ChatRequest): Promise<ChatResult> {
    if (!config.apiKey) {
      throw new OpenRouterError(401, 'no API key configured (Settings → OpenRouter)');
    }

    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
      temperature: request.temperature ?? 0.2,
      max_tokens: request.maxTokens,
    };
    if (request.jsonSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: request.jsonSchema.name,
          strict: true,
          schema: request.jsonSchema.schema,
        },
      };
    }

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        'X-Title': config.appName ?? 'AVE Studio',
      },
      body: JSON.stringify(body),
    });

    const raw = (await response.json().catch(() => ({}))) as RawCompletion;
    if (!response.ok) {
      throw new OpenRouterError(response.status, raw.error?.message ?? response.statusText);
    }

    const content = raw.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new OpenRouterError(502, 'response contained no message content');
    }

    return {
      content,
      model: raw.model ?? request.model,
      usage: raw.usage
        ? {
            promptTokens: raw.usage.prompt_tokens ?? 0,
            completionTokens: raw.usage.completion_tokens ?? 0,
          }
        : null,
    };
  }

  return {
    chat,
    async chatJson<T>(request: ChatRequest): Promise<T> {
      const result = await chat(request);
      try {
        return JSON.parse(result.content) as T;
      } catch {
        throw new OpenRouterError(
          502,
          `model returned malformed JSON: ${result.content.slice(0, 200)}`,
        );
      }
    },
  };
}
