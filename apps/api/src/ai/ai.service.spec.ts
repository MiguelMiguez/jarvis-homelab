import type { AppConfigService, CloudProviderConfig } from '../config/app-config.service.js';
import { AiService, type AiChatInput, type AiStreamEvent } from './ai.service.js';
import { LlmError } from './llm-error.js';
import { LlmRouter } from './llm-router.js';
import type { ChatChunk, ChatRequest, LlmProvider, ModelInfo } from './llm.types.js';
import { CloudLlmProvider } from './providers/cloud-llm.provider.js';
import { collect, sleep } from './testing/fake-http.test-helper.js';
import type { UsageService } from './usage.service.js';

type Script = (signal: AbortSignal) => AsyncGenerator<ChatChunk>;

const DONE: ChatChunk = { type: 'done', usage: { promptTokens: 10, completionTokens: 5 }, finishReason: 'stop' };

class FakeLocal implements LlmProvider {
  readonly id = 'ollama';
  readonly locality = 'local' as const;
  readonly capabilities = { streaming: true, tools: false, vision: false };
  readonly defaultModel = 'local-model';
  readonly maxConcurrency = 1;
  calls: ChatRequest[] = [];
  lastSignal?: AbortSignal;
  constructor(public script: Script) {}
  chat(request: ChatRequest, signal: AbortSignal) {
    this.calls.push(request);
    this.lastSignal = signal;
    return this.script(signal);
  }
  listModels(): Promise<ModelInfo[]> {
    return Promise.resolve([]);
  }
  cost(): number {
    return 0;
  }
}

class FakeCloud extends CloudLlmProvider {
  readonly capabilities = { streaming: true, tools: false, vision: false };
  calls = 0;
  chat(): AsyncIterable<ChatChunk> {
    this.calls += 1;
    return (async function* () {
      yield DONE;
    })();
  }
  listModels(): Promise<ModelInfo[]> {
    return Promise.resolve([]);
  }
}

const cloudConfig: CloudProviderConfig = {
  id: 'openai',
  baseUrl: 'https://example.invalid/v1',
  apiKey: 'k',
  defaultModel: 'cloud-model',
  inputUsdPerMTok: 1_000_000,
  outputUsdPerMTok: 0,
  monthlyBudgetUsd: 5,
  maxConcurrency: 1,
};

function setup(script: Script, { spent = 0, perMinute = 20 } = {}) {
  const local = new FakeLocal(script);
  const cloud = new FakeCloud(cloudConfig, { firstTokenMs: 1, idleMs: 1, totalMs: 1 });
  const config = {
    ai: { defaultProvider: 'ollama', userRequestsPerMinute: perMinute, queueTimeoutMs: 50 },
  } as AppConfigService;
  const usage = {
    record: vi.fn().mockResolvedValue(undefined),
    monthToDateCostUsd: vi.fn().mockResolvedValue(spent),
  };
  const providers = [local, cloud];
  const service = new AiService(providers, new LlmRouter(providers, config), usage as unknown as UsageService, config);
  return { service, local, cloud, usage };
}

const input = (overrides: Partial<AiChatInput> = {}): AiChatInput => ({
  userId: 'user-1',
  messages: [{ role: 'user', content: 'Hola' }],
  sensitivity: 'standard',
  signal: new AbortController().signal,
  ...overrides,
});

describe('AiService.streamChat', () => {
  it('announces provider/model, forwards chunks and records a successful usage row', async () => {
    const { service, usage } = setup(async function* () {
      yield { type: 'delta', text: 'Hola' };
      yield DONE;
    });

    const events = await collect(service.streamChat(input({ conversationId: 'c-1' })));

    expect(events).toEqual<AiStreamEvent[]>([
      { type: 'start', provider: 'ollama', model: 'local-model', locality: 'local' },
      { type: 'delta', text: 'Hola' },
      DONE,
    ]);
    expect(usage.record).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        conversationId: 'c-1',
        provider: 'ollama',
        model: 'local-model',
        usage: DONE.type === 'done' ? DONE.usage : undefined,
        costUsd: 0,
        outcome: 'success',
        firstTokenMs: expect.any(Number),
      }),
    );
  });

  it('records provider errors with their code and rethrows them', async () => {
    const { service, usage } = setup(async function* () {
      yield { type: 'delta', text: 'a' };
      throw new LlmError('timeout', 'slow', true);
    });

    await expect(collect(service.streamChat(input()))).rejects.toMatchObject({ code: 'timeout' });
    expect(usage.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'error', errorCode: 'timeout' }));
  });

  it('aborts the provider and records "cancelled" when the consumer stops early', async () => {
    const { service, local, usage } = setup(async function* () {
      yield { type: 'delta', text: 'a' };
      await sleep(1_000);
      yield DONE;
    });

    for await (const event of service.streamChat(input())) {
      if (event.type === 'delta') break;
    }

    expect(local.lastSignal?.aborted).toBe(true);
    expect(usage.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'cancelled' }));
  });

  it('limits requests per user per minute', async () => {
    const { service } = setup(async function* () {
      yield DONE;
    }, { perMinute: 2 });

    await collect(service.streamChat(input()));
    await collect(service.streamChat(input()));
    await expect(collect(service.streamChat(input()))).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(collect(service.streamChat(input({ userId: 'user-2' })))).resolves.toHaveLength(2);
  });

  it('does not count agent-loop continuations against the per-user limit', async () => {
    const { service } = setup(async function* () {
      yield DONE;
    }, { perMinute: 1 });

    await collect(service.streamChat(input()));
    await expect(collect(service.streamChat(input({ continuation: true })))).resolves.toHaveLength(2);
    await expect(collect(service.streamChat(input({ continuation: true })))).resolves.toHaveLength(2);
    await expect(collect(service.streamChat(input()))).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it('still enforces the cloud budget on continuations', async () => {
    const { service, cloud } = setup(async function* () {}, { spent: 5 });

    await expect(
      collect(service.streamChat(input({ providerId: 'openai', continuation: true }))),
    ).rejects.toMatchObject({ code: 'budget_exceeded' });
    expect(cloud.calls).toBe(0);
  });

  it('refuses a cloud request once the monthly budget is spent, without calling the provider', async () => {
    const { service, cloud } = setup(async function* () {}, { spent: 5 });

    await expect(collect(service.streamChat(input({ providerId: 'openai' })))).rejects.toMatchObject({
      code: 'budget_exceeded',
    });
    expect(cloud.calls).toBe(0);
  });

  it('never calls a cloud provider with sensitive context', async () => {
    const { service, cloud, usage } = setup(async function* () {});

    await expect(
      collect(service.streamChat(input({ providerId: 'openai', sensitivity: 'sensitive' }))),
    ).rejects.toMatchObject({ code: 'sensitive_data_blocked' });
    expect(cloud.calls).toBe(0);
    expect(usage.record).not.toHaveBeenCalled();
  });

  it('computes the cloud cost from token usage', async () => {
    const { service, usage } = setup(async function* () {}, { spent: 0 });

    await collect(service.streamChat(input({ providerId: 'openai' })));

    // 10 prompt tokens * 1e6 USD/MTok / 1e6 = 10 USD
    expect(usage.record).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'openai', locality: 'cloud', costUsd: 10 }),
    );
  });

  it('fails with busy when the single local slot stays taken beyond the queue timeout', async () => {
    const { service } = setup(async function* () {
      await sleep(200);
      yield DONE;
    });

    const first = collect(service.streamChat(input()));
    await sleep(5);
    await expect(collect(service.streamChat(input({ userId: 'user-2' })))).rejects.toMatchObject({ code: 'busy' });
    await first;
  });
});
