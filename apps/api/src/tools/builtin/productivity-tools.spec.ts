import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  ProductivityAgendaTool,
  ProductivityCreateNoteTool,
  ProductivityCreateProjectTool,
  ProductivityCreateTaskTool,
  ProductivityListNotesTool,
  ProductivityListProjectsTool,
  ProductivityListTasksTool,
  ProductivityUpdateTaskTool,
} from './productivity-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'member',
};

describe('PRODUCTIVITY_TOOLS (Stage 5)', () => {
  it('enforces tool invariants and marks every productivity tool as personal', async () => {
    const service = {
      getAgenda: vi.fn(async () => ({ days: 7, overdueTasks: [], upcomingTasks: [], pendingReminders: [], calendarEvents: [], calendarAvailable: false })),
      listProjects: vi.fn(async () => []),
      createProject: vi.fn(async () => ({ id: 'p-1' })),
      listTasks: vi.fn(async () => []),
      createTask: vi.fn(async () => ({ id: 't-1' })),
      updateTask: vi.fn(async () => ({ id: 't-1', status: 'done' })),
      listNotes: vi.fn(async () => []),
      createNote: vi.fn(async () => ({ id: 'n-1' })),
    };

    const tools = [
      new ProductivityAgendaTool(service as never),
      new ProductivityListProjectsTool(service as never),
      new ProductivityCreateProjectTool(service as never),
      new ProductivityListTasksTool(service as never),
      new ProductivityCreateTaskTool(service as never),
      new ProductivityUpdateTaskTool(service as never),
      new ProductivityListNotesTool(service as never),
      new ProductivityCreateNoteTool(service as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.personal).toBe(true);
    }

    const ctx = { user: USER, invocationId: 'inv-1', signal: new AbortController().signal };
    await tools[2]!.execute({ name: 'JARVIS' } as never, ctx);
    expect(service.createProject).toHaveBeenCalledWith(USER, { name: 'JARVIS' }, 'assistant');
    await tools[5]!.execute({ id: 't-1', status: 'done' } as never, ctx);
    expect(service.updateTask).toHaveBeenCalledWith(USER, 't-1', { status: 'done' }, 'assistant');
  });
});
