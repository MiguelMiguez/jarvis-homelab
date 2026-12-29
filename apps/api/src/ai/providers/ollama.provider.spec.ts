import { OllamaProvider } from './ollama.provider.js';
import { collect, sleep, startFakeServer, type FakeServer } from '../testing/fake-http.test-helper.js';

const TIMEOUTS = { firstTokenMs: 2_000, idleMs: 2_000, totalMs: 5_000 };
const request = { model: 'qwen2.5:0.5b', messages: [{ role: 'user' as const, content: 'Hola' }] };

describe('OllamaProvider', () => {
  let server: FakeServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  const provider = (url: string, timeouts = TIMEOUTS) =>
    new OllamaProvider({ baseUrl: url, defaultModel: 'qwen2.5:7b', maxConcurrency: 1 }, timeouts);

  it('streams NDJSON deltas and the final usage, sending the expected request', async () => {
    server = await startFakeServer(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write('{"message":{"role":"assistant","content":"Ho"},"done":false}\n');
      await sleep(5);
      res.write('{"message":{"role":"assistant","content":"la"},"done":false}\n');
      res.end('{"message":{"content":""},"done":true,"done_reason":"stop","prompt_eval_count":11,"eval_count":2}\n');
    });

    const chunks = await collect(
      provider(server.url).chat({ ...request, maxOutputTokens: 64, temperature: 0.2 }, new AbortController().signal),
    );

    expect(chunks).toEqual([
      { type: 'delta', text: 'Ho' },
      { type: 'delta', text: 'la' },
      { type: 'done', usage: { promptTokens: 11, completionTokens: 2 }, finishReason: 'stop' },
    ]);
    expect(server.requests[0]).toMatchObject({ method: 'POST', url: '/api/chat' });
    expect(JSON.parse(server.requests[0]!.body)).toEqual({
      model: 'qwen2.5:0.5b',
      messages: request.messages,
      stream: true,
      options: { temperature: 0.2, num_predict: 64 },
    });
  });

  it('maps 404 to model_not_found', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"model \'nope\' not found"}');
    });

    await expect(collect(provider(server.url).chat(request, new AbortController().signal))).rejects.toMatchObject({
      code: 'model_not_found',
    });
  });

  it('maps a refused connection to unavailable (retryable)', async () => {
    await expect(
      collect(provider('http://127.0.0.1:1').chat(request, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'unavailable', retryable: true });
  });

  it('maps an in-stream error line and a truncated stream to provider_error', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(200);
      res.end(
        _req.url === '/api/chat' && server!.requests.length === 1
          ? '{"message":{"content":"a"}}\n{"error":"CUDA out of memory"}\n'
          : '{"message":{"content":"a"}}\n',
      );
    });

    await expect(collect(provider(server.url).chat(request, new AbortController().signal))).rejects.toMatchObject({
      code: 'provider_error',
      message: expect.stringContaining('CUDA out of memory'),
    });
    await expect(collect(provider(server.url).chat(request, new AbortController().signal))).rejects.toMatchObject({
      code: 'provider_error',
      message: expect.stringContaining('ended before completion'),
    });
  });

  it('times out when the model never starts answering', async () => {
    server = await startFakeServer(() => undefined); // never responds

    await expect(
      collect(provider(server.url, { firstTokenMs: 100, idleMs: 100, totalMs: 1_000 }).chat(request, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('lists installed models', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"models":[{"name":"qwen2.5:0.5b","size":397821319}]}');
    });

    await expect(provider(server.url).listModels(new AbortController().signal)).resolves.toEqual([
      { id: 'qwen2.5:0.5b', sizeBytes: 397821319 },
    ]);
    expect(server.requests[0]).toMatchObject({ method: 'GET', url: '/api/tags' });
  });

  it('sends tools and num_ctx, and emits tool_calls chunks from Ollama', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write(
        '{"message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":"system.current_time","arguments":{}}}]},"done":false}\n',
      );
      res.end('{"message":{"content":""},"done":true,"done_reason":"stop","prompt_eval_count":20,"eval_count":5}\n');
    });

    const p = new OllamaProvider(
      { baseUrl: server.url, defaultModel: 'qwen2.5:7b', maxConcurrency: 1, numCtx: 16384, think: false },
      TIMEOUTS,
    );
    const chunks = await collect(
      p.chat(
        {
          ...request,
          tools: [
            {
              name: 'system.current_time',
              description: 'Hora actual',
              parameters: { type: 'object', properties: {}, additionalProperties: false },
            },
          ],
        },
        new AbortController().signal,
      ),
    );

    expect(chunks).toEqual([
      { type: 'tool_calls', calls: [{ id: 'ollama_call_0', name: 'system.current_time', arguments: {} }] },
      { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'tool_calls' },
    ]);
    const sent = JSON.parse(server.requests[0]!.body) as {
      think: boolean;
      options: { num_ctx: number };
      tools: unknown[];
    };
    expect(sent.think).toBe(false);
    expect(sent.options.num_ctx).toBe(16384);
    expect(sent.tools).toHaveLength(1);
  });

  it('emits native message.thinking and split <think> tags separately from deltas and honors request.think override', async () => {
    server = await startFakeServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write('{"message":{"role":"assistant","thinking":"Analizando paso 1. "},"done":false}\n');
      res.write('{"message":{"role":"assistant","content":"<thi"},"done":false}\n');
      res.write('{"message":{"role":"assistant","content":"nk>Paso 2</th"},"done":false}\n');
      res.write('{"message":{"role":"assistant","content":"ink>Listo."},"done":false}\n');
      res.end('{"message":{"content":""},"done":true,"done_reason":"stop","prompt_eval_count":15,"eval_count":8}\n');
    });

    const p = new OllamaProvider(
      { baseUrl: server.url, defaultModel: 'qwen3:8b', maxConcurrency: 1, numCtx: 16384, think: false },
      TIMEOUTS,
    );
    const chunks = await collect(p.chat({ ...request, think: true }, new AbortController().signal));

    expect(chunks).toEqual([
      { type: 'thinking', text: 'Analizando paso 1. ' },
      { type: 'thinking', text: 'Paso 2' },
      { type: 'delta', text: 'Listo.' },
      { type: 'done', usage: { promptTokens: 15, completionTokens: 8 }, finishReason: 'stop' },
    ]);
    const sent = JSON.parse(server.requests[0]!.body) as { think: boolean };
    expect(sent.think).toBe(true);
  });
});
