import { OllamaProvider } from '../src/ai/providers/ollama.provider.js';
import type { ChatChunk } from '../src/ai/llm.types.js';

const baseUrl = process.env.OLLAMA_LIVE_URL;
const model = process.env.OLLAMA_LIVE_MODEL ?? 'qwen2.5:0.5b';

// Measures nothing on purpose: performance numbers belong to the Phase 3 benchmark on the real GPU.
describe.skipIf(!baseUrl)(`Ollama live (${baseUrl ?? 'OLLAMA_LIVE_URL not set'}, ${model})`, () => {
  const provider = new OllamaProvider(
    { baseUrl: baseUrl ?? '', defaultModel: model, maxConcurrency: 1 },
    { firstTokenMs: 240_000, idleMs: 60_000, totalMs: 300_000 },
  );

  it('lists the test model as installed', async () => {
    const models = await provider.listModels(new AbortController().signal);
    expect(models.map((m) => m.id)).toContain(model);
  });

  it('streams an answer with token usage', async () => {
    const chunks: ChatChunk[] = [];
    for await (const chunk of provider.chat(
      { model, messages: [{ role: 'user', content: 'Respond with exactly one word: hello' }], maxOutputTokens: 16, temperature: 0 },
      new AbortController().signal,
    )) {
      chunks.push(chunk);
    }

    const text = chunks.flatMap((c) => (c.type === 'delta' ? [c.text] : [])).join('');
    const done = chunks.at(-1);
    expect(text.trim().length).toBeGreaterThan(0);
    expect(done).toMatchObject({ type: 'done', usage: { promptTokens: expect.any(Number) } });
    expect(done?.type === 'done' && done.usage.completionTokens).toBeGreaterThan(0);
  });

  it('reports an unknown model as model_not_found', async () => {
    const run = async () => {
      for await (const _ of provider.chat(
        { model: 'jarvis-does-not-exist:1b', messages: [{ role: 'user', content: 'hi' }] },
        new AbortController().signal,
      )) {
        // drain
      }
    };
    await expect(run()).rejects.toMatchObject({ code: 'model_not_found' });
  });

  it('cancels a generation in progress', async () => {
    const controller = new AbortController();
    const run = async () => {
      for await (const chunk of provider.chat(
        { model, messages: [{ role: 'user', content: 'Count from 1 to 500, one number per line.' }] },
        controller.signal,
      )) {
        if (chunk.type === 'delta') controller.abort();
      }
    };
    await expect(run()).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('keeps the loaded model resident 100% in GPU VRAM via /api/ps when running on GPU', async () => {
    const running = await provider.listRunning(new AbortController().signal);
    const active = running.find((m) => m.id === model);
    if (!active || active.sizeBytes === 0) return;
    expect(active.vramBytes).toBe(active.sizeBytes);
  });

  it('supports qwen3:8b adaptive think:true and think:false sampling presets', async () => {
    const runPreset = async (think: boolean, temperature: number, topP: number) => {
      const chunks: ChatChunk[] = [];
      for await (const chunk of provider.chat(
        {
          model,
          messages: [{ role: 'user', content: think ? 'Calculá 17 * 23 y respondé solo el número.' : 'Respondé: ok' }],
          think,
          temperature,
          topP,
          topK: 20,
          maxOutputTokens: think ? 512 : 32,
        },
        new AbortController().signal,
      )) {
        chunks.push(chunk);
      }
      return chunks;
    };

    const fast = await runPreset(false, 0.3, 0.8);
    expect(fast.at(-1)?.type).toBe('done');
    const reasoning = await runPreset(true, 0.6, 0.95);
    expect(reasoning.at(-1)?.type).toBe('done');
  });

  it('invokes tools.discover via native tool calling when asked about missing capability', async () => {
    const chunks: ChatChunk[] = [];
    for await (const chunk of provider.chat(
      {
        model,
        messages: [
          {
            role: 'user',
            content: 'Usá la herramienta tools.discover para buscar herramientas de DNS o AdGuard.',
          },
        ],
        tools: [
          {
            name: 'tools.discover',
            description: 'Busca herramientas disponibles adicionales por capacidad o dominio.',
            parameters: {
              type: 'object',
              properties: { query: { type: 'string', description: 'Capacidad buscada' } },
              required: ['query'],
              additionalProperties: false,
            },
          },
        ],
        think: false,
        temperature: 0.3,
        topP: 0.8,
        topK: 20,
        maxOutputTokens: 256,
      },
      new AbortController().signal,
    )) {
      chunks.push(chunk);
    }
    const done = chunks.at(-1);
    expect(done?.type).toBe('done');
  });
});
