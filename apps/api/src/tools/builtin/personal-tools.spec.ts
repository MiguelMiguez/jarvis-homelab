import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  CurrentTimeTool,
  MemoryForgetTool,
  MemoryRecallArgs,
  MemoryRecallTool,
  MemoryRememberTool,
  ReminderCompleteTool,
  ReminderCreateTool,
  ReminderListArgs,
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

  const ctx = (source?: 'user' | 'llm') => ({
    user: USER,
    invocationId: 'i',
    signal: new AbortController().signal,
    ...(source && { source }),
  });

  it('flags every personal tool as personal (never offered to cloud LLMs)', () => {
    for (const tool of tools) expect(tool.personal).toBe(true);
  });

  it('system.current_time falls back to defaults when the stored locale is invalid', async () => {
    profileMock.getProfile.mockResolvedValueOnce({
      timezone: 'America/Argentina/Buenos_Aires',
      locale: 'x!',
      bio: '',
      routines: '',
      preferences: '',
      updatedAt: null,
    });
    const res = await new CurrentTimeTool(profileMock as never).execute({}, ctx());
    expect(res.localFormatted.length).toBeGreaterThan(5);
  });

  it('memory.recall defaults to 20 results and reports truncation', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({ id: `m${i}` }));
    profileMock.listMemories.mockResolvedValueOnce(rows as never);
    const res = await new MemoryRecallTool(profileMock as never).execute({ query: 'café' }, ctx());
    expect(profileMock.listMemories).toHaveBeenLastCalledWith(USER, { category: undefined, q: 'café', limit: 21 });
    expect(res).toMatchObject({ count: 20, truncated: true });

    profileMock.listMemories.mockResolvedValueOnce(rows.slice(0, 3) as never);
    const small = await new MemoryRecallTool(profileMock as never).execute({ limit: 5 }, ctx());
    expect(profileMock.listMemories).toHaveBeenLastCalledWith(USER, { category: undefined, q: undefined, limit: 6 });
    expect(small).toMatchObject({ count: 3, truncated: false });
  });

  it('reminder.list honours limit and reports truncation', async () => {
    profileMock.listReminders.mockResolvedValueOnce([{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }] as never);
    const res = await new ReminderListTool(profileMock as never).execute({ limit: 2 }, ctx());
    expect(profileMock.listReminders).toHaveBeenLastCalledWith(USER, { status: 'pending', limit: 3 });
    expect(res).toMatchObject({ count: 2, truncated: true });
  });

  it('list tools reject limits outside 1..50', async () => {
    for (const [Args, value] of [
      [MemoryRecallArgs, 0],
      [MemoryRecallArgs, 51],
      [ReminderListArgs, 51],
      [ReminderListArgs, 1.5],
    ] as const) {
      const errors = await validate(plainToInstance(Args, { limit: value }));
      expect(errors.map((e) => e.property)).toEqual(['limit']);
    }
    expect(await validate(plainToInstance(MemoryRecallArgs, { limit: 50 }))).toEqual([]);
  });

  it('passes the change origin (assistant for the model, user for the UI) to the profile service', async () => {
    await new ReminderCreateTool(profileMock as never).execute(
      { title: 'Llamar', dueAt: '2026-12-23T09:00:00-03:00' },
      ctx('llm'),
    );
    expect(profileMock.createReminder).toHaveBeenLastCalledWith(
      USER,
      { title: 'Llamar', dueAt: '2026-12-23T09:00:00-03:00', notes: undefined },
      'assistant',
    );

    await new ReminderCompleteTool(profileMock as never).execute({ reminderId: 'r1' }, ctx('user'));
    expect(profileMock.updateReminder).toHaveBeenLastCalledWith(USER, 'r1', { status: 'completed' }, 'user');

    await new MemoryForgetTool(profileMock as never).execute({ memoryId: 'm1' }, ctx('llm'));
    expect(profileMock.deleteMemory).toHaveBeenLastCalledWith(USER, 'm1', 'assistant');

    await new MemoryRememberTool(profileMock as never).execute({ content: 'x' }, ctx('user'));
    expect(profileMock.createMemory).toHaveBeenLastCalledWith(USER, { category: undefined, content: 'x' }, 'user');
  });
});
