import type { ServerResponse } from 'node:http';
import type { CloudProviderConfig } from '../../config/app-config.service.js';
import { NO_PARAMETERS, TOOL_ID_PATTERN } from '../../tools/tool.types.js';
import { collect, startFakeServer, type FakeServer } from '../testing/fake-http.test-helper.js';
import { OpenAiCompatibleProvider, decodeToolName, encodeToolName } from './openai-compatible.provider.js';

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

  const sse = (res: ServerResponse, chunks: unknown[]) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const chunk of chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    res.end('data: [DONE]\n\n');
  };
  const NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

  it('encodes dotted tool IDs in tools and tool_calls history and decodes returned calls', async () => {
    server = await startFakeServer((_req, res) =>
      sse(res, [
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_a', function: { name: 'system-current_time', arguments: '' } },
                ],
              },
            },
          ],
        },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      ]),
    );

    const chunks = await collect(
      provider(server.url).chat(
        {
          model: 'gpt-test',
          messages: [
            { role: 'user', content: 'Hola' },
            { role: 'assistant', content: '', toolCalls: [{ id: 'prev', name: 'memory.recall', arguments: {} }] },
            { role: 'tool', toolCallId: 'prev', name: 'memory.recall', content: '{}' },
          ],
          tools: [{ name: 'system.current_time', description: 'Hora', parameters: NO_PARAMETERS }],
        },
        new AbortController().signal,
      ),
    );

    const sent = JSON.parse(server.requests[0]!.body) as {
      tools: { function: { name: string } }[];
      messages: { tool_calls?: { function: { name: string } }[] }[];
    };
    const sentNames = [
      ...sent.tools.map((t) => t.function.name),
      ...sent.messages.flatMap((m) => m.tool_calls?.map((c) => c.function.name) ?? []),
    ];
    expect(sentNames).toEqual(['system-current_time', 'memory-recall']);
    for (const name of sentNames) expect(name).toMatch(NAME_PATTERN);
    expect(chunks[0]).toEqual({
      type: 'tool_calls',
      calls: [{ id: 'call_a', name: 'system.current_time', arguments: {} }],
    });
  });

  it('round-trips every valid tool ID unambiguously', () => {
    const ids = ['a.b', 'a__b.c', 'a.b__c', 'a_.b', 'system.current_time', 'x1_2.y_3_'];
    const encoded = ids.map(encodeToolName);
    expect(new Set(encoded).size).toBe(ids.length);
    for (const [i, id] of ids.entries()) {
      expect(TOOL_ID_PATTERN.test(id)).toBe(true);
      expect(encoded[i]).toMatch(NAME_PATTERN);
      expect(decodeToolName(encoded[i]!)).toBe(id);
    }
    expect(decodeToolName('not-a-tool-name')).toBe('not-a-tool-name');
  });

  it('separates tool calls by id when the server omits the index', async () => {
    server = await startFakeServer((_req, res) =>
      sse(res, [
        { choices: [{ delta: { tool_calls: [{ id: 'c1', function: { name: 'memory-recall', arguments: '{"li' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ function: { arguments: 'mit":5}' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ id: 'c2', function: { name: 'reminder-list', arguments: '{}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      ]),
    );

    const chunks = await collect(provider(server.url).chat(request, new AbortController().signal));

    expect(chunks[0]).toEqual({
      type: 'tool_calls',
      calls: [
        { id: 'c1', name: 'memory.recall', arguments: { limit: 5 } },
        { id: 'c2', name: 'reminder.list', arguments: {} },
      ],
    });
    expect(chunks[1]).toMatchObject({ type: 'done', finishReason: 'tool_calls' });
  });

  it('emits reasoning_content and embedded <think> tags as thinking chunks', async () => {
    server = await startFakeServer((_req, res) =>
      sse(res, [
        { choices: [{ delta: { reasoning_content: 'Razonamiento nativo.' } }] },
        { choices: [{ delta: { content: '<think>Detalle' } }] },
        { choices: [{ delta: { content: ' interno</think>Respuesta.' }, finish_reason: 'stop' }] },
      ]),
    );

    const chunks = await collect(provider(server.url).chat(request, new AbortController().signal));

    expect(chunks).toEqual([
      { type: 'thinking', text: 'Razonamiento nativo.' },
      { type: 'thinking', text: 'Detalle' },
      { type: 'thinking', text: ' interno' },
      { type: 'delta', text: 'Respuesta.' },
      { type: 'done', usage: { promptTokens: 0, completionTokens: 0 }, finishReason: 'stop' },
    ]);
  });
});
