import { vi } from 'vitest';
import type { AiChatInput, AiStreamEvent } from '../ai/ai.service.js';
import type { RouteDecision } from '../ai/llm-router.js';
import type { LlmProvider } from '../ai/llm.types.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { HomeAssistantClient } from '../integrations/home-assistant/ha.client.js';
import { HOME_TOOLS } from '../tools/builtin/home-tools.js';
import { ToolError } from '../tools/tool-error.js';
import { NoArguments, NO_PARAMETERS, type ToolDefinition } from '../tools/tool.types.js';
import { ChatService, MAX_TOOL_MESSAGE_CHARS, TOOL_MESSAGE_TRUNCATION_MARKER, type ReplyEvent } from './chat.service.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

const CONV_ID = '01950000-0000-7000-8000-000000000010';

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

function makeDeps(
  locality: 'local' | 'cloud',
  streams: AiStreamEvent[][],
  extraTools: ToolDefinition[] = [],
  routeOverride?: RouteDecision,
) {
  const provider = fakeProvider(locality);
  const route: RouteDecision = routeOverride ?? { kind: 'provider', provider, rerouted: false };
  let callIndex = 0;
  const capturedInputs: AiChatInput[] = [];

  const ai = {
    streamChat: vi.fn((input: AiChatInput) => {
      capturedInputs.push({ ...input, messages: [...input.messages] });
      const events = streams[callIndex++] ?? [];
      return (async function* () {
        for (const e of events) yield e;
      })();
    }),
    resolveRoute: vi.fn(async () => route),
  };

  const conversationRow = {
    id: CONV_ID,
    userId: USER.id,
    title: 'Test',
    sensitivity: 'standard' as const,
    createdAt: new Date(),
    updatedAt: new Date(),
    archivedAt: null,
  };

  const prisma = {
    conversation: {
      findFirst: vi.fn(async () => conversationRow),
      update: vi.fn(async () => conversationRow),
    },
    message: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: { role: string; content: string } }) => ({
        id: '01950000-0000-7000-8000-000000000099',
        conversationId: CONV_ID,
        role: data.role,
        content: data.content,
        provider: provider.id,
        model: 'test-model',
        promptTokens: 10,
        completionTokens: 5,
        createdAt: new Date(),
      })),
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
      memories: [{ id: 'm1', category: 'fact' as const, content: 'Le gusta el café' }],
      pendingReminders: [],
    })),
  };

  const service = new ChatService(
    prisma as never,
    ai as never,
    tools as never,
    registry as never,
    profile as never,
  );

  return { service, ai, tools, profile, prisma, capturedInputs };
}

async function collect(events: AsyncGenerator<ReplyEvent>): Promise<ReplyEvent[]> {
  const out: ReplyEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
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

    const reply = await service.startReply(USER, CONV_ID, { content: '¿Qué hora es?' }, new AbortController().signal);
    const events = await collect(reply.events);

    expect(tools.invoke).toHaveBeenCalledWith({
      toolId: 'system.current_time',
      rawArguments: {},
      user: USER,
      source: 'llm',
      conversationId: CONV_ID,
      providerLocality: 'local',
    });
    expect(events.map((e) => e.type)).toEqual(['tool_call', 'tool_result', 'delta', 'done']);
    expect(events[1]).toMatchObject({ type: 'tool_result', status: 'succeeded', invocationId: 'inv-1' });
    expect(events[3]).toMatchObject({
      type: 'done',
      usage: { promptTokens: 55, completionTokens: 13 },
    });
    // Second LLM call received the tool result message
    expect(capturedInputs[1]?.messages.some((m) => m.role === 'tool' && m.content.includes('12:00'))).toBe(true);
    // Local provider received personal profile context in system prompt
    expect(capturedInputs[0]?.messages[0]?.content).toContain('Ingeniero y dueño del homelab');
    expect(capturedInputs[0]?.messages[0]?.content).toContain('recuerdos y recordatorios');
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

    const reply = await service.startReply(USER, CONV_ID, { content: 'Estado' }, new AbortController().signal);
    await collect(reply.events);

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

    const reply = await service.startReply(USER, CONV_ID, { content: 'Estado' }, new AbortController().signal);
    const events = await collect(reply.events);

    expect(capturedInputs.map((i) => [i.providerId, i.model, i.pinnedRoute])).toEqual([
      ['ollama', undefined, true],
      ['ollama', 'qwen2.5:7b', true],
    ]);
    // The personal context built for the local provider never left it.
    expect(capturedInputs[1]?.messages[0]?.content).toContain('Ingeniero y dueño del homelab');
    expect(events.at(-1)).toMatchObject({ type: 'done' });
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

    const reply = await service.startReply(USER, CONV_ID, { content: 'Hola', provider: 'openai' }, new AbortController().signal);
    await collect(reply.events);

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

    const reply = await service.startReply(USER, CONV_ID, { content: 'Estado' }, new AbortController().signal);
    await collect(reply.events);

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

    const reply = await service.startReply(USER, CONV_ID, { content: 'Reiniciá ollama' }, new AbortController().signal);
    const events = await collect(reply.events);

    expect(events[1]).toMatchObject({
      type: 'tool_result',
      status: 'pending_approval',
      approvalId: 'apr-1',
    });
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

    const reply = await service.startReply(USER, CONV_ID, { content: 'Hacé algo' }, new AbortController().signal);
    const events = await collect(reply.events);

    expect(events[1]).toMatchObject({
      type: 'tool_result',
      status: 'failed',
      errorCode: 'tool_not_found',
    });
    expect(events[2]).toEqual({ type: 'delta', text: 'Esa herramienta no existe.' });
  });

  it('never injects personal profile/memories or personal tools when using a cloud provider', async () => {
    const { service, profile, capturedInputs } = makeDeps('cloud', [
      [
        { type: 'start', provider: 'openai', model: 'gpt-4o-mini', locality: 'cloud' },
        { type: 'delta', text: 'Respuesta cloud.' },
        { type: 'done', usage: { promptTokens: 10, completionTokens: 5 }, finishReason: 'stop' },
      ],
    ]);

    const reply = await service.startReply(
      USER,
      CONV_ID,
      { content: 'Hola', provider: 'openai' },
      new AbortController().signal,
    );
    await collect(reply.events);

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
    await collect((await cloud.service.startReply(USER, CONV_ID, { content: 'Hola', provider: 'openai' }, new AbortController().signal)).events);
    const cloudNames = cloud.capturedInputs[0]?.tools?.map((t) => t.name) ?? [];
    expect(cloudNames.some((n) => n.startsWith('home.'))).toBe(false);

    const local = makeDeps('local', [stream], homeTools);
    await collect((await local.service.startReply(USER, CONV_ID, { content: 'Hola' }, new AbortController().signal)).events);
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
    const { service, profile, capturedInputs, prisma } = makeDeps('local', [holdStream], [], { kind: 'hold' });

    const reply = await service.startReply(USER, CONV_ID, { content: 'Hola' }, new AbortController().signal);
    const events = await collect(reply.events);

    expect(reply.start).toEqual({ provider: 'gaming-mode', model: 'hold', locality: 'local' });
    expect(profile.getPromptContext).not.toHaveBeenCalled();
    expect(capturedInputs[0]?.tools).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ type: 'done' });
    expect(prisma.message.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ role: 'assistant', content: 'JARVIS está en Gaming Mode…', provider: 'gaming-mode' }),
    });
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

    const reply = await service.startReply(
      USER,
      CONV_ID,
      { content: 'Hola', model: 'qwen2.5:7b' },
      new AbortController().signal,
    );
    await collect(reply.events);

    expect(capturedInputs[0]).toMatchObject({ providerId: 'openai', model: undefined, pinnedRoute: true });
    expect(profile.getPromptContext).not.toHaveBeenCalled();
    expect(capturedInputs[0]?.tools?.map((t) => t.name)).toEqual(['system.api_health']);
  });
});
