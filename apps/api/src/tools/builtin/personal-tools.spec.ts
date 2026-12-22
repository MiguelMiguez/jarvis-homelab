import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  CurrentTimeTool,
  MemoryForgetTool,
  MemoryRecallTool,
  MemoryRememberTool,
  ReminderCompleteTool,
  ReminderCreateTool,
  ReminderListTool,
} from './personal-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('Personal built-in tools', () => {
  const profileMock = {
    getProfile: vi.fn(async () => ({
      timezone: 'America/Argentina/Buenos_Aires',
      locale: 'es-AR',
      bio: '',
      routines: '',
      preferences: '',
      updatedAt: null,
    })),
    listMemories: vi.fn(async () => []),
    createMemory: vi.fn(async (_u, dto) => ({ id: 'm1', category: dto.category ?? 'general', content: dto.content })),
    deleteMemory: vi.fn(async () => undefined),
    listReminders: vi.fn(async () => []),
    createReminder: vi.fn(async (_u, dto) => ({ id: 'r1', ...dto, status: 'pending' })),
    updateReminder: vi.fn(async (_u, id, dto) => ({ id, status: dto.status })),
  };

  const tools = [
    new CurrentTimeTool(profileMock as never),
    new MemoryRecallTool(profileMock as never),
    new MemoryRememberTool(profileMock as never),
    new MemoryForgetTool(profileMock as never),
    new ReminderListTool(profileMock as never),
    new ReminderCreateTool(profileMock as never),
    new ReminderCompleteTool(profileMock as never),
  ];

  it('every personal tool passes assertValidTool security invariants', () => {
    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
    }
  });

  it('system.current_time returns timezone and formatted local date', async () => {
    const tool = new CurrentTimeTool(profileMock as never);
    const res = await tool.execute({}, { user: USER, invocationId: 'i1', signal: new AbortController().signal });
    expect(res.timezone).toBe('America/Argentina/Buenos_Aires');
    expect(res.isoUtc).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(res.localFormatted.length).toBeGreaterThan(5);
  });

  it('memory.remember tags memories with source=assistant', async () => {
    const tool = new MemoryRememberTool(profileMock as never);
    await tool.execute(
      { category: 'preference', content: 'Prefiere modo oscuro' },
      { user: USER, invocationId: 'i2', signal: new AbortController().signal },
    );
    expect(profileMock.createMemory).toHaveBeenCalledWith(
      USER,
      { category: 'preference', content: 'Prefiere modo oscuro' },
      'assistant',
    );
  });
});
