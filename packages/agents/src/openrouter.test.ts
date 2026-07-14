import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpenRouterClient, OpenRouterError } from './openrouter';

function mockFetchOnce(status: number, payload: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createOpenRouterClient', () => {
  it('sends auth header and parses a completion', async () => {
    const fetchMock = mockFetchOnce(200, {
      model: 'anthropic/claude-sonnet-4.5',
      choices: [{ message: { content: 'hello' } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });

    const client = createOpenRouterClient({ apiKey: 'sk-test' });
    const result = await client.chat({
      model: 'anthropic/claude-sonnet-4.5',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(result.content).toBe('hello');
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 5 });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
  });

  it('requests structured output when jsonSchema is given', async () => {
    const fetchMock = mockFetchOnce(200, {
      choices: [{ message: { content: '{"score": 88}' } }],
    });

    const client = createOpenRouterClient({ apiKey: 'sk-test' });
    const parsed = await client.chatJson<{ score: number }>({
      model: 'google/gemini-2.5-flash',
      messages: [{ role: 'user', content: 'rate it' }],
      jsonSchema: { name: 'rating', schema: { type: 'object' } },
    });

    expect(parsed.score).toBe(88);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { response_format?: { type: string } };
    expect(body.response_format?.type).toBe('json_schema');
  });

  it('throws a typed error with status and message on API failure', async () => {
    mockFetchOnce(429, { error: { message: 'rate limited' } });
    const client = createOpenRouterClient({ apiKey: 'sk-test' });
    const err = await client
      .chat({ model: 'x', messages: [{ role: 'user', content: 'hi' }] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OpenRouterError);
    expect((err as OpenRouterError).status).toBe(429);
    expect((err as OpenRouterError).message).toContain('rate limited');
  });

  it('fails fast without an API key (no network call)', async () => {
    const fetchMock = mockFetchOnce(200, {});
    const client = createOpenRouterClient({ apiKey: '' });
    await expect(
      client.chat({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toThrow(/no API key/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces malformed JSON from chatJson clearly', async () => {
    mockFetchOnce(200, { choices: [{ message: { content: 'not json{' } }] });
    const client = createOpenRouterClient({ apiKey: 'sk-test' });
    await expect(
      client.chatJson({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toThrow(/malformed JSON/);
  });
});
