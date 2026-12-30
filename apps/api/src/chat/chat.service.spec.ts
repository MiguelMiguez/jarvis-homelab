import { BadRequestException, HttpException } from '@nestjs/common';
import { vi } from 'vitest';
import type { AiChatInput, AiStreamEvent } from '../ai/ai.service.js';
import type { RouteDecision } from '../ai/llm-router.js';
import type { LlmProvider } from '../ai/llm.types.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import type { Message } from '../generated/prisma/client.js';
import { HomeAssistantClient } from '../integrations/home-assistant/ha.client.js';
import { HOME_TOOLS } from '../tools/builtin/home-tools.js';
import { ToolError } from '../tools/tool-error.js';
import { NoArguments, NO_PARAMETERS, type ToolDefinition } from '../tools/tool.types.js';
import { ChatGenerationRegistry } from './chat-generation.registry.js';
import type { ChatGeneration, ChatStreamEvent } from './chat-generation.js';
import {
  ChatService,
  MAX_TOOL_MESSAGE_CHARS,
  TOOL_MESSAGE_TRUNCATION_MARKER,
  toMessageDto,
} from './chat.service.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

const CONV_ID = '01950000-0000-7000-8000-000000000010';
const CONV_B = '01950000-0000-7000-8000-000000000011';

type StreamFactory = (input: AiChatInput) => AsyncGenerator<AiStreamEvent>;

function fakeProvider(locality: 'local' | 'cloud', id = locality === 'local' ? 'ollama' : 'openai'): LlmProvider {
  return {
    id,
    locality,
    capabilities: { streaming: true, tools: true, vision: false },
    defaultModel: 'test-model',
    maxConcurrency: 1,
    chat: () => (async function* () {})(),
    listModels: async () => [],
    cost: () => 0,
  };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
async function flush(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await tick();
}

/**
 * Provider stream driven by the test: events are pushed one by one; it stays open until `end()`
 * and rejects with an AbortError once the request signal is aborted (like the real adapters).
 */
function manualStream(start: AiStreamEvent = { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' }) {
  const queue: AiStreamEvent[] = [start];
  let ended = false;
  let wake: (() => void) | undefined;
  let closed = false;
  const notify = () => {
    wake?.();
    wake = undefined;
  };
  const factory: StreamFactory = (input) =>
    (async function* () {
      try {
        for (;;) {
          if (input.signal.aborted) {
            const error = new Error('aborted');
            error.name = 'AbortError';
            throw error;
          }
          const next = queue.shift();
          if (next) {
            yield next;
            continue;
          }
          if (ended) return;
          await new Promise<void>((resolve) => {
            wake = resolve;
            input.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        }
      } finally {
        closed = true;
      }
    })();
  return {
    factory,
    push(...events: AiStreamEvent[]) {
      queue.push(...events);
      notify();
    },
    end(usage = { promptTokens: 7, completionTokens: 3 }) {
      queue.push({ type: 'done', usage, finishReason: 'stop' });
      ended = true;
      notify();
    },
    get closed() {
      return closed;
    },
  };
}

function makeDeps(
  locality: 'local' | 'cloud',
  streams: (AiStreamEvent[] | StreamFactory)[],
  extraTools: ToolDefinition[] = [],
  routeOverride?: RouteDecision,
  maxActiveGenerationsPerUser = 3,
  options: {
    audit?: { record: ReturnType<typeof vi.fn> };
    settings?: { getTaskModelOverride: ReturnType<typeof vi.fn> };
  } = {},
) {
  const provider = fakeProvider(locality);
  const route: RouteDecision = routeOverride ?? { kind: 'provider', provider, rerouted: false };
  let callIndex = 0;
  const capturedInputs: AiChatInput[] = [];

  const ai = {
    streamChat: vi.fn((input: AiChatInput) => {
      capturedInputs.push({ ...input, messages: [...input.messages] });
      const source = streams[callIndex++] ?? [];
      if (typeof source === 'function') return source(input);
      return (async function* () {
        for (const e of source) yield e;
      })();
    }),
    resolveRoute: vi.fn(async () => route),
  };

  const conversationRow = {
    id: CONV_ID,
    userId: USER.id,
    title: 'Test',
    sensitivity: 'standard' as const,
    summary: null as string | null,
    summaryUpdatedAt: null as Date | null,
    createdAt: new Date(),
    updatedAt: new Date(),
    archivedAt: null as Date | null,
  };

  let messageSeq = 0;
  const prisma = {
    conversation: {
      findFirst: vi.fn(async () => conversationRow),
      findMany: vi.fn(async () => []),
      update: vi.fn(async ({ data }: { data?: Partial<typeof conversationRow> } = {}) => ({
        ...conversationRow,
        ...data,
      })),
    },
    message: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: Partial<Message> & { role: string; content: string } }) => ({
        id: `01950000-0000-7000-8000-0000000001${String(++messageSeq).padStart(2, '0')}`,
        conversationId: CONV_ID,
        status: 'complete',
        errorCode: null,
        errorMessage: null,
        provider: null,
        model: null,
        promptTokens: null,
        completionTokens: null,
        createdAt: new Date(),
        ...data,
      })),
      update: vi.fn(async () => ({})),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
  };

  const tools = {
    invoke: vi.fn(),
  };

  const fakeTools: ToolDefinition[] = [
    {
      id: 'system.api_health',
      description: 'Estado de la API',
      category: 'read',
      riskLevel: 'L0',
      requiredRoles: ['admin', 'member'],
      parameters: NO_PARAMETERS,
      argsType: NoArguments,
      execute: async () => ({ status: 'ok' }),
    },
    {
      id: 'system.current_time',
      personal: true,
      description: 'Hora actual',
      category: 'read',
      riskLevel: 'L0',
      requiredRoles: ['admin', 'member'],
      parameters: NO_PARAMETERS,
      argsType: NoArguments,
      execute: async () => ({ isoUtc: '2026-12-22T15:00:00Z' }),
    },
    {
      id: 'memory.remember',
      personal: true,
      description: 'Guardar recuerdo',
      category: 'write',
      riskLevel: 'L1',
      requiredRoles: ['admin', 'member'],
      parameters: NO_PARAMETERS,
      argsType: NoArguments,
      execute: async () => ({}),
    },
  ];

  const registry = {
    availableTo: vi.fn(() => [...fakeTools, ...extraTools]),
  };

  const profile = {
    getPromptContext: vi.fn(async () => ({
      displayName: 'Miguel',
      timezone: 'America/Argentina/Buenos_Aires',
      locale: 'es-AR',
      bio: 'Ingeniero y dueño del homelab',
      routines: 'Trabaja de 9 a 18',
      preferences: 'Respuestas breves',
      memories: [
        {
          id: 'm1',
          category: 'fact' as const,
          kind: 'fact' as const,
          project: null,
          content: 'Le gusta el café',
          updatedAt: '2026-12-26T12:00:00.000Z',
        },
      ],
      pendingReminders: [],
    })),
    upsertKnowledgeDocument: vi.fn(async () => ({ chunkCount: 1 })),
  };

  const generations = new ChatGenerationRegistry({ chat: { maxActiveGenerationsPerUser } } as never);
  const audit = options.audit ?? { record: vi.fn(async () => undefined) };
  const settings = options.settings;

  const service = new ChatService(
    prisma as never,
    ai as never,
    tools as never,
    registry as never,
    profile as never,
    generations,
    audit as never,
    settings as never,
  );

  /** Data of the last message.update call (the final state of the assistant row). */
  const lastUpdate = () => (prisma.message.update.mock.calls.at(-1) as unknown as [{ data: Record<string, unknown> }])[0].data;

  return { service, ai, tools, profile, prisma, capturedInputs, generations, conversationRow, lastUpdate, audit };
}

/** Everything a client attached from now on receives, until the terminal event. */
function collect(generation: ChatGeneration): Promise<ChatStreamEvent[]> {
  return new Promise((resolve) => {
    const out: ChatStreamEvent[] = [];
    generation.subscribe((e) => {
      out.push(e);
      if (e.event === 'done' || e.event === 'error') resolve(out);
    });
  });
}

/** Reply events only (without the user_message/start preamble or additive status/stage telemetry). */
async function replyEvents(generation: ChatGeneration): Promise<ChatStreamEvent[]> {
  return (await collect(generation)).filter(
    (e) => e.event !== 'user_message' && e.event !== 'start' && e.event !== 'status' && e.event !== 'stage_update',
  );
}

describe('ChatService agent tool-calling loop', () => {
  it('executes LLM tool calls via ToolsService (source=llm) and feeds results back', async () => {
    const { service, tools, capturedInputs } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'c1', name: 'system.current_time', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'delta', text: 'Son las 12:00.' },
        { type: 'done', usage: { promptTokens: 35, completionTokens: 8 }, finishReason: 'stop' },
      ],
    ]);

    tools.invoke.mockResolvedValueOnce({
      invocationId: 'inv-1',
      toolId: 'system.current_time',
      status: 'succeeded',
      result: { localFormatted: '12:00' },
    });

    const generation = await service.startReply(USER, CONV_ID, { content: '¿Qué hora es?' });
    const events = await replyEvents(generation);

    expect(tools.invoke).toHaveBeenCalledWith({
      toolId: 'system.current_time',
      rawArguments: {},
      user: USER,
      source: 'llm',
      conversationId: CONV_ID,
      providerLocality: 'local',
    });
    expect(events.map((e) => e.event).filter((name) => name !== 'status' && name !== 'stage_update')).toEqual([
      'tool_call',
      'tool_result',
      'delta',
      'done',
    ]);
    expect(events[1]).toMatchObject({ event: 'tool_result', data: { status: 'succeeded', invocationId: 'inv-1' } });
    expect(events[3]).toMatchObject({
      event: 'done',
      data: { messageId: generation.messageId, usage: { promptTokens: 55, completionTokens: 13 } },
    });
    // Second LLM call received the tool result message
    expect(capturedInputs[1]?.messages.some((m) => m.role === 'tool' && m.content.includes('12:00'))).toBe(true);
    // Local provider received personal profile context in system prompt
    expect(capturedInputs[0]?.messages[0]?.content).toContain('Ingeniero y dueño del homelab');
    expect(capturedInputs[0]?.messages[0]?.content).toContain('recuerdos y base de conocimiento');
    expect(capturedInputs[0]?.messages[0]?.content).toContain('recordatorios');
    expect(capturedInputs[0]?.tools?.map((t) => t.name)).toEqual([
      'system.api_health',
      'system.current_time',
      'memory.remember',
    ]);
  });

  it('counts only the first LLM call of a reply against the user rate limit', async () => {
    const { service, tools, capturedInputs } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'c1', name: 'system.api_health', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'c2', name: 'system.api_health', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'delta', text: 'Todo bien.' },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'stop' },
      ],
    ]);
    tools.invoke.mockResolvedValue({ invocationId: 'inv', toolId: 'system.api_health', status: 'succeeded', result: {} });

    await collect(await service.startReply(USER, CONV_ID, { content: 'Estado' }));

    expect(capturedInputs.map((i) => i.continuation)).toEqual([undefined, true, true]);
  });

  it('pins the provider decided at the start for every call of the reply (initial + continuations)', async () => {
    const { service, tools, capturedInputs } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'c1', name: 'system.api_health', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'tool_calls' },
      ],
      // Gaming Mode turned on mid-conversation: the pinned local call holds instead of rerouting.
      [
        { type: 'start', provider: 'gaming-mode', model: 'hold', locality: 'local' },
        { type: 'delta', text: 'JARVIS está en Gaming Mode…' },
        { type: 'done', usage: { promptTokens: 0, completionTokens: 0 }, finishReason: 'stop' },
      ],
    ]);
    tools.invoke.mockResolvedValue({ invocationId: 'inv', toolId: 'system.api_health', status: 'succeeded', result: {} });

    const events = await replyEvents(await service.startReply(USER, CONV_ID, { content: 'Estado' }));

    expect(capturedInputs.map((i) => [i.providerId, i.model, i.pinnedRoute])).toEqual([
      ['ollama', undefined, true],
      ['ollama', 'qwen2.5:7b', true],
    ]);
    // The personal context built for the local provider never left it.
    expect(capturedInputs[1]?.messages[0]?.content).toContain('Ingeniero y dueño del homelab');
    expect(events.at(-1)).toMatchObject({ event: 'done' });
  });

  it('tells ToolsService the locality of the provider that proposed the call', async () => {
    const stream = (provider: string): AiStreamEvent[][] => [
      [
        { type: 'start', provider, model: 'm', locality: 'cloud' },
        { type: 'tool_calls', calls: [{ id: 'c1', name: 'system.api_health', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider, model: 'm', locality: 'cloud' },
        { type: 'delta', text: 'ok' },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'stop' },
      ],
    ];
    const { service, tools } = makeDeps('cloud', stream('openai'));
    tools.invoke.mockResolvedValue({ invocationId: 'inv', toolId: 'system.api_health', status: 'succeeded', result: {} });

    await collect(await service.startReply(USER, CONV_ID, { content: 'Hola', provider: 'openai' }));

    expect(tools.invoke).toHaveBeenCalledWith(expect.objectContaining({ source: 'llm', providerLocality: 'cloud' }));
  });

  it('caps oversized tool results before feeding them back to the model', async () => {
    const { service, tools, capturedInputs } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'c1', name: 'system.api_health', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'delta', text: 'ok' },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'stop' },
      ],
    ]);
    tools.invoke.mockResolvedValueOnce({
      invocationId: 'inv',
      toolId: 'system.api_health',
      status: 'succeeded',
      result: { blob: 'x'.repeat(30_000) },
    });

    await collect(await service.startReply(USER, CONV_ID, { content: 'Estado' }));

    const toolMessage = capturedInputs[1]?.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.content).toHaveLength(MAX_TOOL_MESSAGE_CHARS);
    expect(toolMessage?.content.endsWith(TOOL_MESSAGE_TRUNCATION_MARKER)).toBe(true);
  });

  it('surfaces L2 pending_approval without executing the action', async () => {
    const { service, tools } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'c1', name: 'host.restart', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 10, completionTokens: 5 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'delta', text: 'Necesito tu aprobación en Aprobaciones.' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 10 }, finishReason: 'stop' },
      ],
    ]);

    tools.invoke.mockResolvedValueOnce({
      invocationId: 'inv-2',
      toolId: 'host.restart',
      status: 'pending_approval',
      approvalId: 'apr-1',
      expiresAt: '2026-12-22T16:10:00Z',
    });

    const events = await replyEvents(await service.startReply(USER, CONV_ID, { content: 'Reiniciá ollama' }));

    expect(events[1]).toMatchObject({
      event: 'tool_result',
      data: { status: 'pending_approval', approvalId: 'apr-1', expiresAt: '2026-12-22T16:10:00Z' },
    });
    expect(events.at(-1)).toMatchObject({ event: 'done' });
  });

  it('recovers gracefully when a tool throws ToolError', async () => {
    const { service, tools } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'c1', name: 'unknown.tool', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 10, completionTokens: 5 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'delta', text: 'Esa herramienta no existe.' },
        { type: 'done', usage: { promptTokens: 15, completionTokens: 6 }, finishReason: 'stop' },
      ],
    ]);

    tools.invoke.mockRejectedValueOnce(new ToolError('tool_not_found', 'Unknown tool'));

    const events = await replyEvents(await service.startReply(USER, CONV_ID, { content: 'Hacé algo' }));

    expect(events[1]).toMatchObject({
      event: 'tool_result',
      data: { status: 'failed', errorCode: 'tool_not_found' },
    });
    expect(events[2]).toEqual({ event: 'delta', data: { text: 'Esa herramienta no existe.' } });
  });

  it('never injects personal profile/memories or personal tools when using a cloud provider', async () => {
    const { service, profile, capturedInputs } = makeDeps('cloud', [
      [
        { type: 'start', provider: 'openai', model: 'gpt-4o-mini', locality: 'cloud' },
        { type: 'delta', text: 'Respuesta cloud.' },
        { type: 'done', usage: { promptTokens: 10, completionTokens: 5 }, finishReason: 'stop' },
      ],
    ]);

    await collect(await service.startReply(USER, CONV_ID, { content: 'Hola', provider: 'openai' }));

    expect(profile.getPromptContext).not.toHaveBeenCalled();
    expect(capturedInputs[0]?.messages[0]?.content).not.toContain('Ingeniero');
    // Tools flagged `personal` (including system.current_time, which reads the profile) stay local.
    expect(capturedInputs[0]?.tools?.map((t) => t.name)).toEqual(['system.api_health']);
    // The prompt only advertises the tools actually offered.
    expect(capturedInputs[0]?.messages[0]?.content).toContain('herramientas');
    expect(capturedInputs[0]?.messages[0]?.content).not.toMatch(/recuerdos|recordatorios|fecha\/hora/);
  });

  it('offers every home.* tool to local providers only (home state is personal data)', async () => {
    const ha = new HomeAssistantClient({ homeAssistant: null } as never);
    const homeTools: ToolDefinition[] = HOME_TOOLS.map((Tool) => new Tool(ha) as unknown as ToolDefinition);
    expect(homeTools.length).toBeGreaterThan(0);
    expect(homeTools.every((t) => t.id.startsWith('home.') && t.personal === true)).toBe(true);

    const stream: AiStreamEvent[] = [
      { type: 'start', provider: 'x', model: 'm', locality: 'cloud' },
      { type: 'delta', text: 'ok' },
      { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'stop' },
    ];
    const cloud = makeDeps('cloud', [stream], homeTools);
    await collect(await cloud.service.startReply(USER, CONV_ID, { content: 'Hola', provider: 'openai' }));
    const cloudNames = cloud.capturedInputs[0]?.tools?.map((t) => t.name) ?? [];
    expect(cloudNames.some((n) => n.startsWith('home.'))).toBe(false);

    const local = makeDeps('local', [stream], homeTools);
    await collect(await local.service.startReply(USER, CONV_ID, { content: 'Hola' }));
    const localNames = local.capturedInputs[0]?.tools?.map((t) => t.name) ?? [];
    expect(localNames).toEqual(expect.arrayContaining(homeTools.map((t) => t.id)));
  });
});

describe('ChatService during Gaming Mode (ADR-0017)', () => {
  it('on hold: offers no tools, skips the personal context and stores the holding answer', async () => {
    const holdStream: AiStreamEvent[] = [
      { type: 'start', provider: 'gaming-mode', model: 'hold', locality: 'local' },
      { type: 'delta', text: 'JARVIS está en Gaming Mode…' },
      { type: 'done', usage: { promptTokens: 0, completionTokens: 0 }, finishReason: 'stop' },
    ];
    const { service, profile, capturedInputs, prisma, lastUpdate } = makeDeps('local', [holdStream], [], { kind: 'hold' });

    const generation = await service.startReply(USER, CONV_ID, { content: 'Hola' });
    const events = await collect(generation);

    expect(events[1]).toEqual({
      event: 'start',
      data: { provider: 'gaming-mode', model: 'hold', locality: 'local', messageId: generation.messageId },
    });
    expect(profile.getPromptContext).not.toHaveBeenCalled();
    expect(capturedInputs[0]?.tools).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ event: 'done' });
    expect(prisma.message.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ role: 'assistant', status: 'pending', provider: 'gaming-mode' }),
    });
    expect(lastUpdate()).toMatchObject({ content: 'JARVIS está en Gaming Mode…', status: 'complete' });
  });

  it('rerouted to cloud: sends the cloud provider id, no local model name and no personal data', async () => {
    const cloudProvider = fakeProvider('cloud');
    const { service, profile, capturedInputs } = makeDeps(
      'local',
      [
        [
          { type: 'start', provider: 'openai', model: 'gpt-4o-mini', locality: 'cloud' },
          { type: 'delta', text: 'Respuesta cloud.' },
          { type: 'done', usage: { promptTokens: 10, completionTokens: 5 }, finishReason: 'stop' },
        ],
      ],
      [],
      { kind: 'provider', provider: cloudProvider, rerouted: true },
    );

    await collect(await service.startReply(USER, CONV_ID, { content: 'Hola', model: 'qwen2.5:7b' }));

    expect(capturedInputs[0]).toMatchObject({ providerId: 'openai', model: undefined, pinnedRoute: true });
    expect(profile.getPromptContext).not.toHaveBeenCalled();
    expect(capturedInputs[0]?.tools?.map((t) => t.name)).toEqual(['system.api_health']);
  });
});

describe('ChatService server-side generation (ADR-0025)', () => {
  it('stores the user message and a pending assistant row (ordered after it) once the provider accepts', async () => {
    const stream = manualStream();
    const { service, prisma } = makeDeps('local', [stream.factory]);

    const generation = await service.startReply(USER, CONV_ID, { content: 'Hola' });

    const [userCall, assistantCall] = prisma.message.create.mock.calls.map(([arg]) => arg.data);
    expect(userCall).toMatchObject({ role: 'user', content: 'Hola' });
    expect(assistantCall).toMatchObject({ role: 'assistant', content: '', status: 'pending', provider: 'ollama' });
    expect((assistantCall!.createdAt as Date).getTime()).toBeGreaterThan((userCall!.createdAt as Date).getTime());
    expect(generation.status).toBe('pending');
    expect(generation.messageId).toBeTruthy();
    // History fed to the model only contains finished turns.
    expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { conversationId: CONV_ID, status: 'complete' } }));

    stream.end();
    await generation.settled;
  });

  it('keeps generating and persists the full reply after every client detaches (disconnect does not abort)', async () => {
    const stream = manualStream();
    const { service, lastUpdate } = makeDeps('local', [stream.factory]);

    const generation = await service.startReply(USER, CONV_ID, { content: 'Contá hasta tres' });
    const received: ChatStreamEvent[] = [];
    const detach = generation.subscribe((e) => received.push(e));
    stream.push({ type: 'delta', text: 'uno ' });
    await flush();
    detach(); // the HTTP client went away

    stream.push({ type: 'delta', text: 'dos ' }, { type: 'delta', text: 'tres' });
    stream.end({ promptTokens: 4, completionTokens: 3 });
    await generation.settled;

    expect(generation.signal.aborted).toBe(false);
    expect(received.filter((e) => e.event !== 'stage_update' && e.event !== 'status').map((e) => e.event)).toEqual([
      'user_message',
      'start',
      'delta',
    ]);
    expect(generation.outcome).toBe('complete');
    expect(lastUpdate()).toMatchObject({
      content: 'uno dos tres',
      status: 'complete',
      errorCode: null,
      promptTokens: 4,
      completionTokens: 3,
    });
  });

  it('cancel aborts the provider call, stores the partial answer as cancelled and ends the stream', async () => {
    const stream = manualStream();
    const { service, lastUpdate, generations } = makeDeps('local', [stream.factory]);

    const generation = await service.startReply(USER, CONV_ID, { content: 'Escribí un poema largo' });
    const events = collect(generation);
    stream.push({ type: 'delta', text: 'Había una vez' });
    await flush();

    const result = await service.cancelGeneration(USER, CONV_ID);

    expect(result).toEqual({ messageId: generation.messageId, status: 'cancelled' });
    expect(generation.signal.aborted).toBe(true);
    expect(stream.closed).toBe(true);
    expect(lastUpdate()).toMatchObject({ content: 'Había una vez', status: 'cancelled', errorCode: 'cancelled' });
    expect((await events).at(-1)).toEqual({
      event: 'error',
      data: { code: 'cancelled', message: 'Generation cancelled', retryable: false },
    });
    // The conversation is free again; a second cancel is a no-op.
    expect(generations.get(CONV_ID)).toBeUndefined();
    await expect(service.cancelGeneration(USER, CONV_ID)).resolves.toBeNull();
  });

  it('cancel between tool calls stops the loop before the next tool runs', async () => {
    const { service, tools, lastUpdate } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'delta', text: 'Reviso. ' },
        {
          type: 'tool_calls',
          calls: [
            { id: 'c1', name: 'system.api_health', arguments: {} },
            { id: 'c2', name: 'system.api_health', arguments: {} },
          ],
        },
        { type: 'done', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'tool_calls' },
      ],
    ]);
    let generation: ChatGeneration | undefined;
    tools.invoke.mockImplementation(async () => {
      generation?.cancel();
      return { invocationId: 'inv', toolId: 'system.api_health', status: 'succeeded', result: {} };
    });

    generation = await service.startReply(USER, CONV_ID, { content: 'Estado' });
    await generation.settled;

    expect(tools.invoke).toHaveBeenCalledTimes(1);
    expect(generation.outcome).toBe('cancelled');
    expect(lastUpdate()).toMatchObject({ content: 'Reviso. ', status: 'cancelled' });
  });

  it('resume replays the accumulated reply (merged) and tool activity, then live deltas until done', async () => {
    const first = manualStream();
    const second = manualStream();
    const { service, tools } = makeDeps('local', [first.factory, second.factory]);
    tools.invoke.mockResolvedValue({ invocationId: 'inv-1', toolId: 'system.api_health', status: 'succeeded', result: {} });

    const generation = await service.startReply(USER, CONV_ID, { content: 'Estado del server' });
    first.push({ type: 'delta', text: 'Dejame ' }, { type: 'delta', text: 'revisar. ' });
    first.push({ type: 'tool_calls', calls: [{ id: 'c1', name: 'system.api_health', arguments: {} }] });
    first.end({ promptTokens: 1, completionTokens: 1 });
    await flush();
    second.push({ type: 'delta', text: 'Todo ' }, { type: 'delta', text: 'bien' });
    await flush();

    // A client (re)attaches mid-reply.
    const active = await service.findActiveGeneration(USER, CONV_ID);
    expect(active).toBe(generation);
    const resumed = collect(active!);
    second.push({ type: 'delta', text: '.' });
    second.end();
    const events = await resumed;

    const coreEvents = events.filter((e) => e.event !== 'status' && e.event !== 'stage_update');
    expect(coreEvents.map((e) => e.event)).toEqual([
      'user_message',
      'start',
      'delta',
      'tool_call',
      'tool_result',
      'delta',
      'delta',
      'done',
    ]);
    expect(coreEvents[0]).toMatchObject({ data: { role: 'user', content: 'Estado del server' } });
    expect(coreEvents[2]).toEqual({ event: 'delta', data: { text: 'Dejame revisar. ' } });
    expect(coreEvents[5]).toEqual({ event: 'delta', data: { text: 'Todo bien' } });
    expect(coreEvents[6]).toEqual({ event: 'delta', data: { text: '.' } });
    expect(generation.content).toBe('Dejame revisar. Todo bien.');
    // Finished: nothing left to resume.
    await expect(service.findActiveGeneration(USER, CONV_ID)).resolves.toBeUndefined();
  });

  it('get() overlays the live text and status on the in-progress assistant row', async () => {
    const stream = manualStream();
    const { service, prisma } = makeDeps('local', [stream.factory]);
    const generation = await service.startReply(USER, CONV_ID, { content: 'Hola' });
    stream.push({ type: 'delta', text: 'Hola, ' });
    await flush();

    const row = (await prisma.message.create.mock.results[1]!.value) as Message;
    prisma.message.findMany.mockResolvedValueOnce([{ ...row, content: '' }] as never);
    const detail = await service.get(USER, CONV_ID);

    expect(detail.activeGeneration).toEqual({ messageId: generation.messageId, status: 'streaming' });
    expect(detail.messages[0]).toMatchObject({ id: generation.messageId, status: 'streaming', content: 'Hola, ' });

    stream.end();
    await generation.settled;
  });

  it('reports provider failures as an error event and stores the row as error with its code', async () => {
    const { service, lastUpdate } = makeDeps('local', [
      async function* () {
        yield { type: 'start', provider: 'ollama', model: 'm', locality: 'local' } as AiStreamEvent;
        yield { type: 'delta', text: 'Parcial' } as AiStreamEvent;
        const { LlmError } = await import('../ai/llm-error.js');
        throw new LlmError('timeout', 'Provider timed out', true);
      },
    ]);

    const events = await collect(await service.startReply(USER, CONV_ID, { content: 'Hola' }));

    expect(events.at(-1)).toEqual({ event: 'error', data: { code: 'timeout', message: 'Provider timed out', retryable: true } });
    expect(lastUpdate()).toMatchObject({ content: 'Parcial', status: 'error', errorCode: 'timeout', errorMessage: 'Provider timed out' });
  });

  it('refuses a second send in the same conversation (409 generation_in_progress)', async () => {
    const stream = manualStream();
    const { service } = makeDeps('local', [stream.factory]);
    const generation = await service.startReply(USER, CONV_ID, { content: 'uno' });

    const error = await service.startReply(USER, CONV_ID, { content: 'dos' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(409);
    expect((error as HttpException).getResponse()).toMatchObject({ code: 'generation_in_progress' });

    stream.end();
    await generation.settled;
  });

  it('caps concurrent generations per user (429 too_many_generations) and frees the slot when one ends', async () => {
    const a = manualStream();
    const b = manualStream();
    const { service, generations } = makeDeps('local', [a.factory, b.factory], [], undefined, 1);
    const generation = await service.startReply(USER, CONV_ID, { content: 'uno' });

    const error = await service.startReply(USER, CONV_B, { content: 'dos' }).catch((e: unknown) => e);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({ code: 'too_many_generations' });
    expect(generations.countForUser(USER.id)).toBe(1);

    a.push({ type: 'delta', text: 'uno ok' });
    a.end();
    await generation.settled;
    const next = await service.startReply(USER, CONV_B, { content: 'dos' });
    b.push({ type: 'delta', text: 'dos ok' });
    b.end();
    await next.settled;
  });

  it('refuses archived conversations with code conversation_archived, reserving nothing', async () => {
    const { service, conversationRow, generations } = makeDeps('local', []);
    conversationRow.archivedAt = new Date();

    const error = await service.startReply(USER, CONV_ID, { content: 'hola' }).catch((e: unknown) => e);
    expect((error as HttpException).getStatus()).toBe(409);
    expect((error as HttpException).getResponse()).toMatchObject({ code: 'conversation_archived' });
    expect(generations.get(CONV_ID)).toBeUndefined();
  });

  it('releases the conversation and stores nothing when refused before acceptance', async () => {
    const { service, ai, prisma, generations } = makeDeps('local', []);
    const { LlmError } = await import('../ai/llm-error.js');
    // Provider slot never granted (e.g. queue timeout): the first next() rejects.
    ai.streamChat.mockImplementationOnce(
      () =>
        ({
          next: () => Promise.reject(new LlmError('busy', 'Provider busy', true)),
          return: () => Promise.resolve({ done: true, value: undefined }),
        }) as never,
    );

    await expect(service.startReply(USER, CONV_ID, { content: 'hola' })).rejects.toMatchObject({ code: 'busy' });
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(generations.get(CONV_ID)).toBeUndefined();
  });
});

describe('toMessageDto', () => {
  const base: Message = {
    id: 'm-1',
    conversationId: CONV_ID,
    role: 'assistant',
    content: 'medio',
    status: 'streaming',
    errorCode: null,
    errorMessage: null,
    provider: 'ollama',
    model: 'm',
    promptTokens: null,
    completionTokens: null,
    trace: null,
    createdAt: new Date('2026-12-24T12:00:00Z'),
  };

  it('reports in-progress rows without a live generation as interrupted errors', () => {
    expect(toMessageDto(base)).toMatchObject({ status: 'error', errorCode: 'interrupted', content: 'medio' });
  });

  it('keeps stored terminal statuses as they are', () => {
    expect(toMessageDto({ ...base, status: 'cancelled', errorCode: 'cancelled' })).toMatchObject({
      status: 'cancelled',
      errorCode: 'cancelled',
    });
    expect(toMessageDto({ ...base, role: 'user', status: 'complete' })).toMatchObject({ status: 'complete', errorCode: null });
  });
});

describe('ChatService.list search (q) and summarize', () => {
  it('filters conversations by title, summary, or complete messages when q is provided', async () => {
    const { service, prisma } = makeDeps('local', []);

    await service.list(USER, { q: '  docker  ' });

    expect(prisma.conversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: USER.id,
          archivedAt: null,
          OR: [
            { title: { contains: 'docker', mode: 'insensitive' } },
            { summary: { contains: 'docker', mode: 'insensitive' } },
            { messages: { some: { status: 'complete', content: { contains: 'docker', mode: 'insensitive' } } } },
          ],
        }),
      }),
    );
  });

  it('omits where.OR when q is whitespace only', async () => {
    const { service, prisma } = makeDeps('local', []);

    await service.list(USER, { q: '   ' });

    const callArg = (prisma.conversation.findMany.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0];
    expect(callArg.where).not.toHaveProperty('OR');
  });

  it('rejects summarize when fewer than 2 complete messages exist', async () => {
    const { service, prisma } = makeDeps('local', []);
    prisma.message.findMany.mockResolvedValueOnce([{ role: 'user', content: 'Hola' }] as never);

    await expect(service.summarize(USER, CONV_ID)).rejects.toThrow(BadRequestException);
  });

  it('rejects summarize when Gaming Mode holds the local model', async () => {
    const { service, prisma } = makeDeps('local', [], [], { kind: 'hold' });
    prisma.message.findMany.mockResolvedValueOnce([
      { role: 'assistant', content: 'Todo ok.' },
      { role: 'user', content: 'Estado?' },
    ] as never);

    await expect(service.summarize(USER, CONV_ID)).rejects.toThrow(BadRequestException);
  });

  it('summarizes locally using summary model override, indexes into RAG, and records audit event', async () => {
    const settings = { getTaskModelOverride: vi.fn(async () => 'qwen3:8b-summary') };
    const { service, prisma, profile, audit, capturedInputs } = makeDeps(
      'local',
      [
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b-summary', locality: 'local' },
          { type: 'delta', text: 'Objetivo: revisar Docker. ' },
          { type: 'delta', text: 'Decisión: mantener pgvector.' },
          { type: 'done', usage: { promptTokens: 40, completionTokens: 20 }, finishReason: 'stop' },
        ],
      ],
      [],
      undefined,
      3,
      { settings },
    );
    prisma.message.findMany.mockResolvedValueOnce([
      { role: 'assistant', content: 'Docker OK con pgvector.' },
      { role: 'user', content: '¿Cómo quedó Docker?' },
    ] as never);

    const dto = await service.summarize(USER, CONV_ID);

    expect(settings.getTaskModelOverride).toHaveBeenCalledWith('summary');
    expect(capturedInputs[0]?.model).toBe('qwen3:8b-summary');
    expect(prisma.conversation.update).toHaveBeenCalledWith({
      where: { id: CONV_ID },
      data: {
        summary: 'Objetivo: revisar Docker. Decisión: mantener pgvector.',
        summaryUpdatedAt: expect.any(Date),
      },
    });
    expect(profile.upsertKnowledgeDocument).toHaveBeenCalledWith(
      USER,
      {
        sourceType: 'conversation_summary',
        sourceKey: CONV_ID,
        title: 'Test',
        content: 'Objetivo: revisar Docker. Decisión: mantener pgvector.',
      },
      'assistant',
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'chat.summarize',
        outcome: 'success',
        target: { type: 'conversation', id: CONV_ID },
        metadata: { messageCount: 2, locality: 'local', provider: 'ollama' },
      }),
    );
    expect(dto.summary).toBe('Objetivo: revisar Docker. Decisión: mantener pgvector.');
  });

  it('summarizes on cloud without indexing into personal RAG', async () => {
    const { service, prisma, profile, audit } = makeDeps('cloud', [
      [
        { type: 'start', provider: 'openai', model: 'cloud-model', locality: 'cloud' },
        { type: 'delta', text: 'Resumen en nube.' },
        { type: 'done', usage: { promptTokens: 30, completionTokens: 10 }, finishReason: 'stop' },
      ],
    ]);
    prisma.message.findMany.mockResolvedValueOnce([
      { role: 'assistant', content: 'Listo.' },
      { role: 'user', content: 'Resumí esto.' },
    ] as never);

    const dto = await service.summarize(USER, CONV_ID);

    expect(dto.summary).toBe('Resumen en nube.');
    expect(profile.upsertKnowledgeDocument).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'chat.summarize',
        outcome: 'success',
        metadata: { messageCount: 2, locality: 'cloud', provider: 'openai' },
      }),
    );
  });

  it('defers write tool calls emitted in the same step as read tool calls', async () => {
    const { service, tools, capturedInputs } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        {
          type: 'tool_calls',
          calls: [
            { id: 'r1', name: 'system.current_time', arguments: {} },
            { id: 'w1', name: 'memory.remember', arguments: { content: 'placeholder' } },
          ],
        },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 10 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen2.5:7b', locality: 'local' },
        { type: 'delta', text: 'Leído primero.' },
        { type: 'done', usage: { promptTokens: 30, completionTokens: 6 }, finishReason: 'stop' },
      ],
    ]);

    tools.invoke.mockResolvedValueOnce({
      invocationId: 'inv-read',
      toolId: 'system.current_time',
      status: 'succeeded',
      result: { localFormatted: '12:00' },
    });

    const generation = await service.startReply(USER, CONV_ID, { content: 'Guardá la hora actual' });
    const events = await replyEvents(generation);

    expect(tools.invoke).toHaveBeenCalledTimes(1);
    expect(tools.invoke).toHaveBeenCalledWith(expect.objectContaining({ toolId: 'system.current_time' }));
    expect(events).toContainEqual({
      event: 'tool_result',
      data: expect.objectContaining({ callId: 'w1', toolId: 'memory.remember', status: 'deferred', errorCode: 'deferred' }),
    });
    const deferredMsg = capturedInputs[1]?.messages.find((m) => m.role === 'tool' && m.toolCallId === 'w1');
    expect(deferredMsg?.content).toContain('"deferred":true');
  });

  it('intercepts a hallucinated write confirmation and forces a corrective retry', async () => {
    const { service, tools, capturedInputs } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: '✅ Recordatorio creado correctamente.' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 10 }, finishReason: 'stop' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'w1', name: 'memory.remember', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 35, completionTokens: 8 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Listo, guardado de verdad.' },
        { type: 'done', usage: { promptTokens: 45, completionTokens: 6 }, finishReason: 'stop' },
      ],
    ]);

    tools.invoke.mockResolvedValueOnce({
      invocationId: 'inv-real',
      toolId: 'memory.remember',
      status: 'succeeded',
      result: { id: 'm-1' },
    });

    const generation = await service.startReply(
      USER,
      CONV_ID,
      { content: 'creame un recordatorio de comprar leche' },
      { voiceMode: true },
    );
    const events = await replyEvents(generation);
    const text = events
      .filter((e) => e.event === 'delta')
      .map((e) => e.data.text)
      .join('');

    expect(tools.invoke).toHaveBeenCalledTimes(1);
    expect(text).not.toContain('Recordatorio creado correctamente');
    expect(text).toBe('Listo, guardado de verdad.');
    expect(capturedInputs[1]?.messages.some((m) => m.content.includes('[Verificación del sistema]'))).toBe(true);
  });

  it('returns an honest fallback when the model keeps hallucinating after retry', async () => {
    const { service, tools } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: '✅ Recordatorio creado correctamente.' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 10 }, finishReason: 'stop' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: '✅ Recordatorio creado correctamente.' },
        { type: 'done', usage: { promptTokens: 30, completionTokens: 10 }, finishReason: 'stop' },
      ],
    ]);

    const generation = await service.startReply(
      USER,
      CONV_ID,
      { content: 'creame un recordatorio' },
      { voiceMode: true },
    );
    const events = await replyEvents(generation);
    const text = events
      .filter((e) => e.event === 'delta')
      .map((e) => e.data.text)
      .join('');

    expect(tools.invoke).not.toHaveBeenCalled();
    expect(text).not.toContain('Recordatorio creado correctamente');
    expect(text).toMatch(/No ejecuté ninguna herramienta de modificación/i);
  });

  it('isolates history and skips summary when maxHistoryMessages=0 or historySince is passed', async () => {
    const fresh = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Ok.' },
        { type: 'done', usage: { promptTokens: 10, completionTokens: 2 }, finishReason: 'stop' },
      ],
    ]);
    fresh.conversationRow.summary = 'Resumen viejo de otra tarea';
    await collect(
      await fresh.service.startReply(USER, CONV_ID, { content: 'prendeme la tele' }, { maxHistoryMessages: 0, voiceMode: true }),
    );
    expect(fresh.prisma.message.findMany).not.toHaveBeenCalled();
    expect(fresh.capturedInputs[0]?.messages[0]?.content).not.toContain('Resumen viejo de otra tarea');
    expect(fresh.capturedInputs[0]?.messages[0]?.content).toContain('Modo voz activo');

    const since = new Date('2026-12-28T12:00:00Z');
    const scoped = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Ok.' },
        { type: 'done', usage: { promptTokens: 10, completionTokens: 2 }, finishReason: 'stop' },
      ],
    ]);
    scoped.conversationRow.summary = 'Resumen viejo';
    await collect(
      await scoped.service.startReply(USER, CONV_ID, { content: 'y agregá otro' }, { historySince: since, voiceMode: true }),
    );
    expect(scoped.prisma.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ createdAt: { gte: since } }),
      }),
    );
    expect(scoped.capturedInputs[0]?.messages[0]?.content).not.toContain('Resumen viejo');
  });

  it('forwards ToolError.details into the tool message and tool_result event', async () => {
    const { service, tools, capturedInputs } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'c1', name: 'memory.remember', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 10, completionTokens: 5 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Faltó el argumento.' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 4 }, finishReason: 'stop' },
      ],
    ]);

    tools.invoke.mockRejectedValueOnce(new ToolError('invalid_arguments', 'Invalid tool arguments', ['projectId: must be a UUID']));

    const events = await replyEvents(await service.startReply(USER, CONV_ID, { content: 'guardá esto' }));
    expect(events).toContainEqual({
      event: 'tool_result',
      data: expect.objectContaining({
        callId: 'c1',
        status: 'failed',
        errorCode: 'invalid_arguments',
        message: 'Invalid tool arguments: projectId: must be a UUID',
      }),
    });
    const toolMsg = capturedInputs[1]?.messages.find((m) => m.role === 'tool' && m.toolCallId === 'c1');
    expect(toolMsg?.content).toContain('projectId: must be a UUID');
  });

  it('captures thinking events and persists them in the message trace', async () => {
    const { service, lastUpdate } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'thinking', text: 'Pensando la respuesta.' },
        { type: 'delta', text: 'Hola!' },
        { type: 'done', usage: { promptTokens: 12, completionTokens: 6 }, finishReason: 'stop' },
      ],
    ]);

    const events = await replyEvents(await service.startReply(USER, CONV_ID, { content: 'hola', think: true }));
    expect(events.some((e) => e.event === 'thinking' && e.data.text === 'Pensando la respuesta.')).toBe(true);
    const doneEvent = events.find((e) => e.event === 'done');
    expect(doneEvent?.data.trace?.thinking).toHaveLength(1);
    expect(lastUpdate().trace).toMatchObject({
      version: 1,
      thinking: [expect.objectContaining({ text: 'Pensando la respuesta.' })],
    });
  });

  it('recovers from an empty model response instead of saving an empty complete message', async () => {
    const { service, lastUpdate } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'done', usage: { promptTokens: 10, completionTokens: 0 }, finishReason: 'stop' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Respuesta recuperada.' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'stop' },
      ],
    ]);

    const events = await replyEvents(await service.startReply(USER, CONV_ID, { content: 'decime algo' }));
    const text = events
      .filter((e) => e.event === 'delta')
      .map((e) => e.data.text)
      .join('');
    expect(text).toBe('Respuesta recuperada.');
    expect(lastUpdate().trace).toMatchObject({ guardInterventions: 1 });
  });

  it('executes a 3-item mutation batch in staged_batch mode and returns a verified summary', async () => {
    const { service, tools, capturedInputs } = makeDeps('local', [
      // Stage 1 (items 1-2)
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        {
          type: 'tool_calls',
          calls: [
            { id: 'c1', name: 'memory.remember', arguments: {} },
            { id: 'c2', name: 'memory.remember', arguments: {} },
          ],
        },
        { type: 'done', usage: { promptTokens: 30, completionTokens: 10 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Etapa 1 lista.' },
        { type: 'done', usage: { promptTokens: 40, completionTokens: 6 }, finishReason: 'stop' },
      ],
      // Stage 2 (item 3)
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        {
          type: 'tool_calls',
          calls: [{ id: 'c3', name: 'memory.remember', arguments: {} }],
        },
        { type: 'done', usage: { promptTokens: 30, completionTokens: 8 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Etapa 2 lista.' },
        { type: 'done', usage: { promptTokens: 40, completionTokens: 6 }, finishReason: 'stop' },
      ],
    ]);

    tools.invoke
      .mockResolvedValueOnce({ invocationId: 'i1', toolId: 'memory.remember', status: 'succeeded', result: { id: 'm1' } })
      .mockResolvedValueOnce({ invocationId: 'i2', toolId: 'memory.remember', status: 'succeeded', result: { id: 'm2' } })
      .mockResolvedValueOnce({ invocationId: 'i3', toolId: 'memory.remember', status: 'succeeded', result: { id: 'm3' } });

    const prompt = [
      'Guardá exactamente estos 3 recuerdos:',
      '1. category: "fact", content: "Uno"',
      '2. category: "fact", content: "Dos"',
      '3. category: "fact", content: "Tres"',
    ].join('\n');

    const events = await collect(await service.startReply(USER, CONV_ID, { content: prompt }));
    const startEvent = events.find((e) => e.event === 'start');
    expect(startEvent?.data.plan?.strategy).toBe('staged_batch');
    expect(startEvent?.data.plan?.totalStages).toBe(2);
    expect(tools.invoke).toHaveBeenCalledTimes(3);
    // Stage 1 only got items 1-2, NOT item 3
    const firstUserMsg = capturedInputs[0]?.messages.at(-1)?.content ?? '';
    expect(firstUserMsg).toContain('Uno');
    expect(firstUserMsg).toContain('Dos');
    expect(firstUserMsg).not.toContain('Tres');
    // Final text is the server-verified batch summary
    const finalText = events
      .filter((e) => e.event === 'delta')
      .map((e) => e.data.text)
      .join('');
    expect(finalText).toContain('Acciones ejecutadas y verificadas (3)');
    const doneEvent = events.find((e) => e.event === 'done');
    expect(doneEvent?.data.trace?.verifiedMutations).toBe(3);
    expect(doneEvent?.data.trace?.plan.stages.every((s) => s.status === 'completed')).toBe(true);
  });

  it('intercepts plural hallucinated confirmations and forces a corrective retry', async () => {
    const { service, tools } = makeDeps('local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Recuerdos guardados con éxito:\n- Uno\n- Dos' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 10 }, finishReason: 'stop' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'w1', name: 'memory.remember', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 30, completionTokens: 8 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Guardado real.' },
        { type: 'done', usage: { promptTokens: 35, completionTokens: 5 }, finishReason: 'stop' },
      ],
    ]);
    tools.invoke.mockResolvedValueOnce({ invocationId: 'i1', toolId: 'memory.remember', status: 'succeeded', result: { id: 'm1' } });

    const events = await replyEvents(await service.startReply(USER, CONV_ID, { content: 'Guardá este recuerdo: Uno' }));
    const text = events
      .filter((e) => e.event === 'delta')
      .map((e) => e.data.text)
      .join('');
    expect(tools.invoke).toHaveBeenCalledTimes(1);
    expect(text).toBe('Guardado real.');
    expect(text).not.toContain('Recuerdos guardados con éxito');
  });
});
