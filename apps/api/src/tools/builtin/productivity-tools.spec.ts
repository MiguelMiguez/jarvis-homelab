import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  ProductivityAgendaTool,
  ProductivityCreateNoteTool,
  ProductivityCreateProjectTool,
  ProductivityCreateTaskTool,
  ProductivityDeleteNoteTool,
  ProductivityDeleteProjectTool,
  ProductivityDeleteTaskTool,
  ProductivityListNotesTool,
  ProductivityListProjectsTool,
  ProductivityListTasksTool,
  ProductivityUpdateNoteTool,
  ProductivityUpdateProjectTool,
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
      updateProject: vi.fn(async () => ({ id: 'p-1', status: 'archived' })),
      deleteProject: vi.fn(async () => undefined),
      listTasks: vi.fn(async () => []),
      createTask: vi.fn(async () => ({ id: 't-1' })),
      updateTask: vi.fn(async () => ({ id: 't-1', status: 'done' })),
      deleteTask: vi.fn(async () => undefined),
      listNotes: vi.fn(async () => []),
      createNote: vi.fn(async () => ({ id: 'n-1' })),
      updateNote: vi.fn(async () => ({ id: 'n-1', title: 'Editada' })),
      deleteNote: vi.fn(async () => undefined),
    };

    const tools = [
      new ProductivityAgendaTool(service as never),
      new ProductivityListProjectsTool(service as never),
      new ProductivityCreateProjectTool(service as never),
      new ProductivityUpdateProjectTool(service as never),
      new ProductivityDeleteProjectTool(service as never),
      new ProductivityListTasksTool(service as never),
      new ProductivityCreateTaskTool(service as never),
      new ProductivityUpdateTaskTool(service as never),
      new ProductivityDeleteTaskTool(service as never),
      new ProductivityListNotesTool(service as never),
      new ProductivityCreateNoteTool(service as never),
      new ProductivityUpdateNoteTool(service as never),
      new ProductivityDeleteNoteTool(service as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.personal).toBe(true);
    }

    const ctx = { user: USER, invocationId: 'inv-1', signal: new AbortController().signal };
    const projectId = '11111111-2222-3333-4444-555555555555';
    const taskId = '22222222-2222-3333-4444-555555555555';
    const noteId = '33333333-3333-3333-4444-555555555555';

    await tools[2]!.execute({ name: 'JARVIS' } as never, ctx);
    expect(service.createProject).toHaveBeenCalledWith(USER, { name: 'JARVIS' }, 'assistant');
    await tools[7]!.execute({ id: taskId, status: 'done', notes: 'Verificado' } as never, ctx);
    expect(service.updateTask).toHaveBeenCalledWith(USER, taskId, { status: 'done', notes: 'Verificado' }, 'assistant');
    await tools[12]!.execute({ id: noteId } as never, ctx);
    expect(service.deleteNote).toHaveBeenCalledWith(USER, noteId, 'assistant');

    // Fuzzy resolution by projectName / non-UUID projectId (e.g. voice transcription mismatch)
    service.listProjects.mockResolvedValue([
      { id: projectId, name: 'Improvements Home Lab', slug: 'improvements-home-lab', description: '', status: 'active' },
    ] as never);
    await tools[6]!.execute(
      { title: 'Configurar API meteorológica', projectName: 'Improved Home Lab' } as never,
      ctx,
    );
    expect(service.createTask).toHaveBeenLastCalledWith(
      USER,
      { title: 'Configurar API meteorológica', notes: undefined, projectId, priority: undefined, dueAt: undefined },
      'assistant',
    );

    // Update note accepts projectName
    await tools[11]!.execute({ id: noteId, projectName: 'Improvements Home Lab' } as never, ctx);
    expect(service.updateNote).toHaveBeenLastCalledWith(USER, noteId, { projectId }, 'assistant');

    // Delete project and task by name/title
    service.listTasks.mockResolvedValue([{ id: taskId, title: 'Configurar API meteorológica' }] as never);
    await tools[8]!.execute({ title: 'API meteorologica' } as never, ctx);
    expect(service.deleteTask).toHaveBeenLastCalledWith(USER, taskId, 'assistant');
    await tools[4]!.execute({ name: 'Improvements Home Lab' } as never, ctx);
    expect(service.deleteProject).toHaveBeenLastCalledWith(USER, projectId, 'assistant');
  });
});
