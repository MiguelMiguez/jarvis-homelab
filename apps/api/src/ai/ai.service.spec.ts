import type { AppConfigService, CloudProviderConfig } from '../config/app-config.service.js';
import { GAMING_MODE_HOLD_MESSAGE } from '../gaming/gaming-mode.constants.js';
import type { GamingModeStateService } from '../gaming/gaming-mode.state.js';
import { AiService, GAMING_HOLD_MODEL, GAMING_HOLD_PROVIDER, type AiChatInput, type AiStreamEvent } from './ai.service.js';
import { LlmError } from './llm-error.js';
import { LlmRouter } from './llm-router.js';
import type { ChatChunk, ChatRequest, LlmProvider, ModelInfo } from './llm.types.js';
import { CloudLlmProvider } from './providers/cloud-llm.provider.js';
import { collect, sleep } from './testing/fake-http.test-helper.js';
import type { SettingsService } from '../settings/settings.service.js';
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

function setup(
  script: Script,
  {
    spent = 0,
    perMinute = 20,
    gamingActive = false,
    gamingCloudFallback = false,
    settings,
  }: {
    spent?: number;
    perMinute?: number;
    gamingActive?: boolean;
    gamingCloudFallback?: boolean;
    settings?: Pick<SettingsService, 'getEffectiveDefaultModel'> &
      Partial<Pick<SettingsService, 'getEffectiveCloudBudgetUsd'>>;
  } = {},
) {
  const local = new FakeLocal(script);
  const cloud = new FakeCloud(cloudConfig, { firstTokenMs: 1, idleMs: 1, totalMs: 1 });
  const config = {
    ai: { defaultProvider: 'ollama', userRequestsPerMinute: perMinute, queueTimeoutMs: 50, gamingCloudFallback },
  } as AppConfigService;
  const usage = {
    record: vi.fn().mockResolvedValue(undefined),
    monthToDateCostUsd: vi.fn().mockResolvedValue(spent),
  };
  const gaming = { isActive: vi.fn(async () => gamingActive) };
  const providers = [local, cloud];
  const service = new AiService(
    providers,
    new LlmRouter(providers, config),
    usage as unknown as UsageService,
    config,
    gaming as unknown as GamingModeStateService,
    settings as unknown as SettingsService | undefined,
  );
  return { service, local, cloud, usage, gaming };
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

describe('AiService during Gaming Mode (ADR-0017)', () => {
  const HOLD_EVENTS: AiStreamEvent[] = [
    { type: 'start', provider: GAMING_HOLD_PROVIDER, model: GAMING_HOLD_MODEL, locality: 'local' },
    { type: 'delta', text: GAMING_MODE_HOLD_MESSAGE },
    { type: 'done', usage: { promptTokens: 0, completionTokens: 0 }, finishReason: 'stop' },
  ];

  it('answers the holding message without calling (or loading) the local model', async () => {
    const { service, local, cloud, usage } = setup(async function* () {
      yield DONE;
    }, { gamingActive: true });

    await expect(collect(service.streamChat(input()))).resolves.toEqual(HOLD_EVENTS);
    expect(local.calls).toHaveLength(0);
    expect(cloud.calls).toBe(0);
    expect(usage.record).not.toHaveBeenCalled();
  });

  it('holding message is Spanish and explains how to exit without the LLM', () => {
    expect(GAMING_MODE_HOLD_MESSAGE).toMatch(/^JARVIS está en Gaming Mode: la IA local está en pausa/);
    expect(GAMING_MODE_HOLD_MESSAGE).toContain('gaming.stop');
    expect(GAMING_MODE_HOLD_MESSAGE).toContain('Herramientas');
    expect(GAMING_MODE_HOLD_MESSAGE).toContain('Aprobaciones');
  });

  it('uses the local model as usual when Gaming Mode is not active', async () => {
    const { service, local, gaming } = setup(async function* () {
      yield DONE;
    });

    await collect(service.streamChat(input()));
    expect(gaming.isActive).toHaveBeenCalled();
    expect(local.calls).toHaveLength(1);
  });

  it('with GAMING_CLOUD_FALLBACK, moves standard requests to cloud with the cloud default model', async () => {
    const { service, local, cloud } = setup(async function* () {
      yield DONE;
    }, { gamingActive: true, gamingCloudFallback: true });

    const events = await collect(service.streamChat(input({ model: 'qwen2.5:7b' })));
    expect(events[0]).toEqual({ type: 'start', provider: 'openai', model: 'cloud-model', locality: 'cloud' });
    expect(local.calls).toHaveLength(0);
    expect(cloud.calls).toBe(1);
  });

  it('never moves sensitive conversations to cloud, even with the fallback enabled', async () => {
    const { service, local, cloud } = setup(async function* () {
      yield DONE;
    }, { gamingActive: true, gamingCloudFallback: true });

    await expect(collect(service.streamChat(input({ sensitivity: 'sensitive' })))).resolves.toEqual(HOLD_EVENTS);
    expect(local.calls).toHaveLength(0);
    expect(cloud.calls).toBe(0);
  });

  it('holds instead of failing when the rerouted cloud request is over budget', async () => {
    const { service, cloud } = setup(async function* () {}, {
      gamingActive: true,
      gamingCloudFallback: true,
      spent: 5,
    });

    await expect(collect(service.streamChat(input()))).resolves.toEqual(HOLD_EVENTS);
    expect(cloud.calls).toBe(0);
  });

  it('keeps an explicit cloud choice and skips the Gaming Mode lookup for it', async () => {
    const { service, cloud, gaming } = setup(async function* () {}, { gamingActive: true });

    const events = await collect(service.streamChat(input({ providerId: 'openai' })));
    expect(events[0]).toMatchObject({ provider: 'openai', locality: 'cloud' });
    expect(cloud.calls).toBe(1);
    expect(gaming.isActive).not.toHaveBeenCalled();
  });

  describe('pinned route (ChatService: one provider per reply, ADR-0010 review H2)', () => {
    it('a pinned local continuation holds when Gaming Mode turns on, even with the cloud fallback', async () => {
      const { service, local, cloud, usage } = setup(async function* () {
        yield DONE;
      }, { gamingActive: true, gamingCloudFallback: true });

      await expect(
        collect(service.streamChat(input({ providerId: 'ollama', continuation: true, pinnedRoute: true }))),
      ).resolves.toEqual(HOLD_EVENTS);
      expect(local.calls).toHaveLength(0);
      expect(cloud.calls).toBe(0);
      expect(usage.record).not.toHaveBeenCalled();
    });

    it('the same request without the pin would be rerouted to cloud (what the pin prevents)', async () => {
      const { service, cloud } = setup(async function* () {
        yield DONE;
      }, { gamingActive: true, gamingCloudFallback: true });

      const events = await collect(service.streamChat(input({ providerId: 'ollama', continuation: true })));
      expect(events[0]).toMatchObject({ provider: 'openai', locality: 'cloud' });
      expect(cloud.calls).toBe(1);
    });

    it('a pinned local request uses the local model (and its model name) when Gaming Mode is off', async () => {
      const { service, local } = setup(async function* () {
        yield DONE;
      });

      const events = await collect(service.streamChat(input({ providerId: 'ollama', model: 'qwen2.5:7b', pinnedRoute: true })));
      expect(events[0]).toEqual({ type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' });
      expect(local.calls).toHaveLength(1);
    });

    it('a pinned cloud request stays on cloud during Gaming Mode and keeps budget and sensitivity checks', async () => {
      const { service, cloud, gaming } = setup(async function* () {}, { gamingActive: true });

      const events = await collect(service.streamChat(input({ providerId: 'openai', pinnedRoute: true })));
      expect(events[0]).toMatchObject({ provider: 'openai', locality: 'cloud' });
      expect(cloud.calls).toBe(1);
      expect(gaming.isActive).not.toHaveBeenCalled();

      await expect(
        collect(service.streamChat(input({ providerId: 'openai', pinnedRoute: true, sensitivity: 'sensitive' }))),
      ).rejects.toMatchObject({ code: 'sensitive_data_blocked' });
      const overBudget = setup(async function* () {}, { spent: 5 });
      await expect(
        collect(overBudget.service.streamChat(input({ providerId: 'openai', pinnedRoute: true }))),
      ).rejects.toMatchObject({ code: 'budget_exceeded' });
    });
  });
});

describe('AiService with SettingsService runtime overrides', () => {
  it('uses settings.getEffectiveDefaultModel when input.model is omitted', async () => {
    const settings = {
      getEffectiveDefaultModel: vi.fn(async () => 'qwen3:8b'),
    };
    const { service, local } = setup(async function* () {
      yield DONE;
    }, { settings });

    const events = await collect(service.streamChat(input()));

    expect(settings.getEffectiveDefaultModel).toHaveBeenCalledWith(local);
    expect(events[0]).toEqual({ type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' });
    expect(local.calls[0]?.model).toBe('qwen3:8b');
  });

  it('keeps explicit input.model when not rerouted', async () => {
    const settings = {
      getEffectiveDefaultModel: vi.fn(async () => 'qwen3:8b'),
    };
    const { service, local } = setup(async function* () {
      yield DONE;
    }, { settings });

    const events = await collect(service.streamChat(input({ model: 'qwen2.5:7b' })));

    expect(settings.getEffectiveDefaultModel).not.toHaveBeenCalled();
    expect(events[0]).toEqual({ type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' });
    expect(local.calls[0]?.model).toBe('qwen2.5:7b');
  });

  it('ignores local input.model and uses cloud effective default model when rerouted during Gaming Mode', async () => {
    const settings = {
      getEffectiveDefaultModel: vi.fn(async (provider: LlmProvider) =>
        provider.locality === 'cloud' ? 'gemini-runtime-model' : 'qwen3:8b',
      ),
      getEffectiveCloudBudgetUsd: vi.fn(async (provider: CloudLlmProvider) => provider.monthlyBudgetUsd),
    };
    const { service, local, cloud } = setup(async function* () {
      yield DONE;
    }, { gamingActive: true, gamingCloudFallback: true, settings });

    const events = await collect(service.streamChat(input({ model: 'qwen2.5:7b' })));

    expect(settings.getEffectiveDefaultModel).toHaveBeenCalledWith(cloud);
    expect(events[0]).toEqual({ type: 'start', provider: 'openai', model: 'gemini-runtime-model', locality: 'cloud' });
    expect(local.calls).toHaveLength(0);
    expect(cloud.calls).toBe(1);
  });
});
