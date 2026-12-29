import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  AutomationCreateTool,
  AutomationDeleteTool,
  AutomationListTool,
  AutomationRunsTool,
  AutomationRunNowTool,
  AutomationToggleTool,
  AutomationUpdateTool,
} from './automation-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('AUTOMATION_TOOLS (Stage 6)', () => {
  it('validates invariants and marks all automation tools as personal', async () => {
    const service = {
      list: vi.fn(async () => []),
      listRuns: vi.fn(async () => [
        { id: 'r-1', status: 'succeeded' },
        { id: 'r-2', status: 'failed' },
      ]),
      create: vi.fn(async () => ({ id: 'a-1' })),
      update: vi.fn(async () => ({ id: 'a-1', enabled: false })),
      runById: vi.fn(async () => ({ id: 'r-1', status: 'succeeded' })),
      remove: vi.fn(async () => undefined),
    };

    const tools = [
      new AutomationListTool(service as never),
      new AutomationRunsTool(service as never),
      new AutomationCreateTool(service as never),
      new AutomationUpdateTool(service as never),
      new AutomationToggleTool(service as never),
      new AutomationRunNowTool(service as never),
      new AutomationDeleteTool(service as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.personal).toBe(true);
    }

    const ctx = { user: USER, invocationId: 'inv-1', signal: new AbortController().signal };
    await tools[2]!.execute(
      { name: 'Test', scheduleHour: 9, actionType: 'notify_message', message: 'Hola' } as never,
      ctx,
    );
    expect(service.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ name: 'Test', scheduleHour: 9, actionConfig: { message: 'Hola' } }),
      'assistant',
    );
    await tools[2]!.execute(
      {
        name: 'Noticias Notion',
        scheduleHour: 6,
        actionType: 'assistant_prompt',
        prompt: 'Buscá noticias de ayer y cargalas en Notion',
        notifyOnComplete: false,
        respectQuietHours: false,
      } as never,
      ctx,
    );
    expect(service.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        name: 'Noticias Notion',
        scheduleHour: 6,
        actionType: 'assistant_prompt',
        actionConfig: {
          prompt: 'Buscá noticias de ayer y cargalas en Notion',
          notifyOnComplete: false,
        },
        respectQuietHours: false,
      }),
      'assistant',
    );
    const autoId = '11111111-2222-3333-4444-555555555555';
    service.list.mockResolvedValue([
      { id: autoId, name: 'Noticias Notion', actionConfig: { prompt: 'Old prompt', notifyOnComplete: false } },
    ] as never);
    await tools[3]!.execute(
      { currentName: 'noticias notion', scheduleHour: 7, prompt: 'New detailed prompt' } as never,
      ctx,
    );
    expect(service.update).toHaveBeenCalledWith(
      USER,
      autoId,
      { scheduleHour: 7, actionConfig: { prompt: 'New detailed prompt', notifyOnComplete: false } },
      'assistant',
    );
    await tools[4]!.execute({ name: 'Noticias Notion', enabled: false } as never, ctx);
    expect(service.update).toHaveBeenLastCalledWith(USER, autoId, { enabled: false }, 'assistant');
    const runsResult = (await tools[1]!.execute({ name: 'Noticias Notion', limit: 1 } as never, ctx)) as {
      count: number;
      runs: { id: string }[];
    };
    expect(service.listRuns).toHaveBeenCalledWith(USER, autoId);
    expect(runsResult.count).toBe(1);
    expect(runsResult.runs[0]?.id).toBe('r-1');
    await tools[6]!.execute({ id: autoId } as never, ctx);
    expect(service.remove).toHaveBeenCalledWith(USER, autoId, 'assistant');
  });
});
