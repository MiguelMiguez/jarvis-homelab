import { vi } from 'vitest';
import { AgentRegistry } from '../agents/agent-registry.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { AutomationWorkflowService } from './automation-workflow.service.js';

const ADMIN: AuthenticatedUser = {
  id: 'u-1',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('AutomationWorkflowService', () => {
  const agents = new AgentRegistry();

  it('refuses to run when Gaming Mode is active', async () => {
    const service = new AutomationWorkflowService(
      { resolveRoute: vi.fn() } as never,
      { getPromptContext: vi.fn() } as never,
      { isActive: vi.fn(async () => true) } as never,
      { availableTo: vi.fn(() => []) } as never,
      { invoke: vi.fn() } as never,
      agents,
    );

    await expect(service.run(ADMIN, 'Buscá noticias de hoy')).rejects.toThrow(/Modo Juego/i);
  });

  it('refuses to run if resolved route is not local', async () => {
    const service = new AutomationWorkflowService(
      {
        resolveRoute: vi.fn(async () => ({
          kind: 'provider',
          provider: { id: 'gemini', locality: 'cloud' },
          rerouted: false,
        })),
      } as never,
      { getPromptContext: vi.fn() } as never,
      { isActive: vi.fn(async () => false) } as never,
      { availableTo: vi.fn(() => []) } as never,
      { invoke: vi.fn() } as never,
      agents,
    );

    await expect(service.run(ADMIN, 'Buscá noticias de hoy')).rejects.toThrow(/local no disponible/i);
  });

  it('excludes L2 and automation.* tools and executes a chained local workflow via ToolsService', async () => {
    const offeredToolsSeen: string[][] = [];
    let callCount = 0;

    const ai = {
      resolveRoute: vi.fn(async () => ({
        kind: 'provider',
        provider: { id: 'ollama', locality: 'local' },
        rerouted: false,
      })),
      streamChat: vi.fn(async function* (input: { tools?: { name: string }[] }) {
        offeredToolsSeen.push((input.tools ?? []).map((t) => t.name));
        yield { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' };
        callCount += 1;
        if (callCount === 1) {
          yield {
            type: 'tool_calls',
            calls: [{ id: 'c1', name: 'web.search', arguments: { query: 'noticias argentina', categories: 'news' } }],
          };
        } else if (callCount === 2) {
          yield {
            type: 'tool_calls',
            calls: [{ id: 'c2', name: 'notion.create_page', arguments: { title: 'Resumen 2026-12-28', content: '- Titular' } }],
          };
        } else {
          yield { type: 'delta', text: 'Página creada: Resumen 2026-12-28 (https://notion.so/resumen)' };
        }
        yield { type: 'done', usage: { promptTokens: 100, completionTokens: 20 }, finishReason: 'stop' };
      }),
    };

    const available = [
      { id: 'web.search', category: 'read', description: 'search', riskLevel: 'L0', parameters: { type: 'object', properties: {} } },
      { id: 'notion.create_page', category: 'write', description: 'create', riskLevel: 'L1', personal: true, parameters: { type: 'object', properties: {} } },
      { id: 'automation.create', category: 'write', description: 'auto', riskLevel: 'L1', personal: true, parameters: { type: 'object', properties: {} } },
      { id: 'host.restart_service', category: 'write', description: 'l2', riskLevel: 'L2', parameters: { type: 'object', properties: {} } },
    ];

    const toolsService = {
      invoke: vi.fn(async ({ toolId }: { toolId: string }) => ({
        invocationId: `inv-${toolId}`,
        toolId,
        status: 'succeeded',
        result: toolId === 'web.search' ? { results: [{ title: 'Titular' }] } : { url: 'https://notion.so/resumen' },
      })),
    };

    const service = new AutomationWorkflowService(
      ai as never,
      { getPromptContext: vi.fn(async () => undefined) } as never,
      { isActive: vi.fn(async () => false) } as never,
      { availableTo: vi.fn(() => available) } as never,
      toolsService as never,
      agents,
    );

    const res = await service.run(
      ADMIN,
      'Buscá noticias políticas de Argentina y cargalo en una nueva página de Notion con la fecha de hoy',
    );

    expect(offeredToolsSeen[0]).toEqual(['web.search', 'notion.create_page']);
    expect(offeredToolsSeen[0]).not.toContain('automation.create');
    expect(offeredToolsSeen[0]).not.toContain('host.restart_service');
    expect(toolsService.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        toolId: 'web.search',
        user: ADMIN,
        source: 'llm',
        providerLocality: 'local',
      }),
    );
    expect(toolsService.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        toolId: 'notion.create_page',
        user: ADMIN,
        source: 'llm',
        providerLocality: 'local',
      }),
    );
    expect(res.toolsExecuted).toEqual(['web.search', 'notion.create_page']);
    expect(res.summary).toContain('https://notion.so/resumen');
  });

  it('defers write tools emitted in the same step as read tools until real read results exist', async () => {
    let callCount = 0;
    const toolMsgsSeen: string[] = [];

    const ai = {
      resolveRoute: vi.fn(async () => ({
        kind: 'provider',
        provider: { id: 'ollama', locality: 'local' },
        rerouted: false,
      })),
      streamChat: vi.fn(async function* (input: { messages: { role: string; content: string }[] }) {
        for (const msg of input.messages) {
          if (msg.role === 'tool' && !toolMsgsSeen.includes(msg.content)) {
            toolMsgsSeen.push(msg.content);
          }
        }
        yield { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' };
        callCount += 1;
        if (callCount === 1) {
          yield {
            type: 'tool_calls',
            calls: [
              { id: 'r1', name: 'web.search', arguments: { query: 'noticias argentina' } },
              { id: 'w1', name: 'notion.create_page', arguments: { title: 'Hoy', content: '- [Noticia 1](URL1)' } },
            ],
          };
        } else if (callCount === 2) {
          yield {
            type: 'tool_calls',
            calls: [
              {
                id: 'w2',
                name: 'notion.create_page',
                arguments: { title: 'Hoy', content: '- [Titular real](https://example.com/n1)' },
              },
            ],
          };
        } else {
          yield { type: 'delta', text: 'Listo: https://notion.so/real' };
        }
        yield { type: 'done', usage: { promptTokens: 50, completionTokens: 10 }, finishReason: 'stop' };
      }),
    };

    const available = [
      { id: 'web.search', category: 'read', description: 'search', riskLevel: 'L0', parameters: { type: 'object', properties: {} } },
      { id: 'notion.create_page', category: 'write', description: 'create', riskLevel: 'L1', personal: true, parameters: { type: 'object', properties: {} } },
    ];

    const toolsService = {
      invoke: vi.fn(async ({ toolId }: { toolId: string }) => ({
        invocationId: `inv-${toolId}`,
        toolId,
        status: 'succeeded',
        result: toolId === 'web.search' ? { results: [{ title: 'Titular real', url: 'https://example.com/n1' }] } : { url: 'https://notion.so/real' },
      })),
    };

    const service = new AutomationWorkflowService(
      ai as never,
      { getPromptContext: vi.fn(async () => undefined) } as never,
      { isActive: vi.fn(async () => false) } as never,
      { availableTo: vi.fn(() => available) } as never,
      toolsService as never,
      agents,
    );

    const res = await service.run(ADMIN, 'Buscá noticias en Argentina y creá una página en Notion');

    expect(toolsService.invoke).toHaveBeenCalledTimes(2);
    expect(toolsService.invoke).toHaveBeenNthCalledWith(1, expect.objectContaining({ toolId: 'web.search' }));
    expect(toolsService.invoke).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        toolId: 'notion.create_page',
        rawArguments: { title: 'Hoy', content: '- [Titular real](https://example.com/n1)' },
      }),
    );
    expect(toolMsgsSeen.some((m) => m.includes('"deferred":true'))).toBe(true);
    expect(res.summary).toContain('https://notion.so/real');
  });
});
