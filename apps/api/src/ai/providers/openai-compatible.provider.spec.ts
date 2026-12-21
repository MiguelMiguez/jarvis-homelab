import type { CloudProviderConfig } from '../../config/app-config.service.js';
import { collect, startFakeServer, type FakeServer } from '../testing/fake-http.test-helper.js';
import { OpenAiCompatibleProvider } from './openai-compatible.provider.js';

const TIMEOUTS = { firstTokenMs: 2_000, idleMs: 2_000, totalMs: 5_000 };
const API_KEY = 'sk-test-0123456789abcdefghij';
const request = { model: 'gpt-test', messages: [{ role: 'user' as const, content: 'Hola' }] };

describe('OpenAiCompatibleProvider', () => {
  let server: FakeServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  const provider = (url: string, overrides: Partial<CloudProviderConfig> = {}) =>
    new OpenAiCompatibleProvider(
      {
        id: 'openai',
        baseUrl: `${url}/v1/`,
        apiKey: API_KEY,
        defaultModel: 'gpt-test',
        inputUsdPerMTok: 2,
        outputUsdPerMTok: 8,
        monthlyBudgetUsd: 5,
        maxConcurrency: 2,
        ...overrides,
      },
      TIMEOUTS,
    );

  it('streams SSE deltas, reads usage from the final chunk and authenticates with the key', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': keep-alive\n\n');
      res.write('data: {"choices":[{"delta":{"role":"assistant","content":"Ho"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"la"},"finish_reason":"stop"}]}\n\n');
      res.write('data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":500}}\n\n');
      res.end('data: [DONE]\n\n');
    });
    const cloud = provider(server.url);

    const chunks = await collect(cloud.chat({ ...request, maxOutputTokens: 32 }, new AbortController().signal));

    expect(chunks).toEqual([
      { type: 'delta', text: 'Ho' },
      { type: 'delta', text: 'la' },
      { type: 'done', usage: { promptTokens: 1000, completionTokens: 500 }, finishReason: 'stop' },
    ]);
    const sent = server.requests[0]!;
    expect(sent.url).toBe('/v1/chat/completions');
    expect(sent.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(JSON.parse(sent.body)).toMatchObject({ stream: true, stream_options: { include_usage: true }, max_tokens: 32 });
    expect(cloud.cost({ promptTokens: 1000, completionTokens: 500 })).toBeCloseTo(0.006, 9);
    expect(cloud.locality).toBe('cloud');
  });

  it('never returns the upstream body of an auth error (it may echo the key)', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(`{"error":{"message":"Incorrect API key provided: ${API_KEY}"}}`);
    });

    const error = await collect(provider(server.url).chat(request, new AbortController().signal)).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'auth' });
    expect((error as Error).message).not.toContain(API_KEY);
    expect((error as Error).message).not.toContain('sk-');
  });

  it('scrubs key-looking tokens from other upstream errors', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(`{"error":"bad request for ${API_KEY} and sk-otherkey12345678"}`);
    });

    const error = await collect(provider(server.url).chat(request, new AbortController().signal)).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'bad_request' });
    expect((error as Error).message).toContain('[REDACTED]');
    expect((error as Error).message).not.toMatch(/sk-[a-z0-9]/i);
  });

  it('maps 429 to rate_limited (retryable)', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(429);
      res.end('slow down');
    });

    await expect(collect(provider(server.url).chat(request, new AbortController().signal))).rejects.toMatchObject({
      code: 'rate_limited',
      retryable: true,
    });
  });
});
