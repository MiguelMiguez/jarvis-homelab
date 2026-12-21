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
});
