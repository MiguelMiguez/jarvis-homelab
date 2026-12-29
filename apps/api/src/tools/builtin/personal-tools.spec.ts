import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  CurrentTimeTool,
  KnowledgeDeleteNoteTool,
  KnowledgeListTool,
  KnowledgeNavigateTool,
  KnowledgeReadTool,
  KnowledgeSaveNoteTool,
  KnowledgeSearchTool,
  MemoryForgetTool,
  MemoryRecallArgs,
  MemoryRecallTool,
  MemoryRememberTool,
  MemoryUpdateTool,
  ReminderCompleteTool,
  ReminderCreateTool,
  ReminderDeleteTool,
  ReminderListArgs,
  ReminderListTool,
  ReminderUpdateTool,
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
    searchMemories: vi.fn(async () => []),
    createMemory: vi.fn(async (_u, dto) => ({ id: 'm1', category: dto.category ?? 'general', content: dto.content })),
    updateMemory: vi.fn(async (_u, id, dto) => ({ id, ...dto })),
    deleteMemory: vi.fn(async () => undefined),
    searchKnowledge: vi.fn(async () => []),
    listKnowledgeDocuments: vi.fn(async () => [{ sourceType: 'note', sourceKey: 'note:1', title: 'Nota vieja' }]),
    getKnowledgeDocument: vi.fn(async (_u, q) => ({
      sourceType: q.sourceType,
      sourceKey: q.sourceKey,
      title: 'Arquitectura',
      project: null,
      chunkCount: 1,
      content: 'Contenido completo',
      updatedAt: '2026-12-29T00:00:00.000Z',
    })),
    upsertKnowledgeDocument: vi.fn(async (_u, dto) => ({ sourceType: 'note', sourceKey: 'n', title: dto.title, chunkCount: 1 })),
    deleteKnowledgeDocument: vi.fn(async () => undefined),
    navigateAllEntities: vi.fn(async () => ({ query: 'nota', total: 0, items: [] })),
    listReminders: vi.fn(async () => []),
    createReminder: vi.fn(async (_u, dto) => ({ id: 'r1', ...dto, status: 'pending' })),
    updateReminder: vi.fn(async (_u, id, dto) => ({ id, status: dto.status })),
    deleteReminder: vi.fn(async () => undefined),
  };

  const tools = [
    new CurrentTimeTool(profileMock as never),
    new MemoryRecallTool(profileMock as never),
    new MemoryRememberTool(profileMock as never),
    new MemoryUpdateTool(profileMock as never),
    new MemoryForgetTool(profileMock as never),
    new KnowledgeNavigateTool(profileMock as never),
    new KnowledgeListTool(profileMock as never),
    new KnowledgeReadTool(profileMock as never),
    new KnowledgeSearchTool(profileMock as never),
    new KnowledgeSaveNoteTool(profileMock as never),
    new KnowledgeDeleteNoteTool(profileMock as never),
    new ReminderListTool(profileMock as never),
    new ReminderCreateTool(profileMock as never),
    new ReminderUpdateTool(profileMock as never),
    new ReminderCompleteTool(profileMock as never),
    new ReminderDeleteTool(profileMock as never),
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

  it('memory.remember passes provenance metadata and tags origin=assistant', async () => {
    const tool = new MemoryRememberTool(profileMock as never);
    await tool.execute(
      { category: 'decision', kind: 'decision', project: 'jarvis', content: 'Usar pgvector' },
      { user: USER, invocationId: 'i2', signal: new AbortController().signal },
    );
    expect(profileMock.createMemory).toHaveBeenCalledWith(
      USER,
      {
        category: 'decision',
        kind: 'decision',
        project: 'jarvis',
        sourceDetail: undefined,
        supersedesId: undefined,
        content: 'Usar pgvector',
      },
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

  it('memory.recall uses hybrid searchMemories when query is given and listMemories otherwise', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({ id: `m${i}` }));
    profileMock.searchMemories.mockResolvedValueOnce(rows as never);
    const res = await new MemoryRecallTool(profileMock as never).execute({ query: 'café', project: 'casa' }, ctx());
    expect(profileMock.searchMemories).toHaveBeenLastCalledWith(USER, 'café', {
      category: undefined,
      kind: undefined,
      project: 'casa',
      includeOutdated: false,
      limit: 21,
    });
    expect(res).toMatchObject({ count: 20, truncated: true });

    profileMock.listMemories.mockResolvedValueOnce(rows.slice(0, 3) as never);
    const small = await new MemoryRecallTool(profileMock as never).execute({ limit: 5, includeOutdated: true }, ctx());
    expect(profileMock.listMemories).toHaveBeenLastCalledWith(USER, {
      category: undefined,
      kind: undefined,
      project: undefined,
      status: 'all',
      limit: 6,
    });
    expect(small).toMatchObject({ count: 3, truncated: false });
  });

  it('knowledge.search and knowledge.save_note delegate to ProfileService', async () => {
    await new KnowledgeSearchTool(profileMock as never).execute({ query: 'pgvector', project: 'jarvis' }, ctx('llm'));
    expect(profileMock.searchKnowledge).toHaveBeenLastCalledWith(USER, 'pgvector', { project: 'jarvis', limit: 6 });

    await new KnowledgeSaveNoteTool(profileMock as never).execute(
      { title: 'Nota', content: 'Detalle técnico', project: 'jarvis' },
      ctx('llm'),
    );
    expect(profileMock.upsertKnowledgeDocument).toHaveBeenLastCalledWith(
      USER,
      { title: 'Nota', content: 'Detalle técnico', project: 'jarvis', sourceType: 'note' },
      'assistant',
    );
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

    const validUuid = '11111111-2222-3333-4444-555555555555';
    await new ReminderCompleteTool(profileMock as never).execute({ reminderId: validUuid }, ctx('user'));
    expect(profileMock.updateReminder).toHaveBeenLastCalledWith(USER, validUuid, { status: 'completed' }, 'user');

    await new MemoryUpdateTool(profileMock as never).execute({ memoryId: validUuid, status: 'outdated' }, ctx('llm'));
    expect(profileMock.updateMemory).toHaveBeenLastCalledWith(
      USER,
      validUuid,
      { content: undefined, category: undefined, kind: undefined, status: 'outdated', project: undefined },
      'assistant',
    );

    await new MemoryForgetTool(profileMock as never).execute({ memoryId: validUuid }, ctx('llm'));
    expect(profileMock.deleteMemory).toHaveBeenLastCalledWith(USER, validUuid, 'assistant');

    await new MemoryRememberTool(profileMock as never).execute({ content: 'x' }, ctx('user'));
    expect(profileMock.createMemory).toHaveBeenLastCalledWith(
      USER,
      {
        category: undefined,
        kind: undefined,
        project: undefined,
        sourceDetail: undefined,
        supersedesId: undefined,
        content: 'x',
      },
      'user',
    );
  });

  it('reminder.create normalizes naive local datetimes using the profile timezone', async () => {
    await new ReminderCreateTool(profileMock as never).execute(
      { title: 'Reunión', dueAt: '2026-12-29T15:00' },
      ctx('llm'),
    );
    expect(profileMock.createReminder).toHaveBeenLastCalledWith(
      USER,
      { title: 'Reunión', dueAt: '2026-12-29T15:00:00-03:00', notes: undefined },
      'assistant',
    );
  });

  it('reminder.update, complete, delete resolve fuzzy titles and reminder.list filters by query', async () => {
    const reminders = [
      { id: '11111111-2222-3333-4444-555555555555', title: 'Gestionar tareas del proyecto', notes: null, status: 'pending' },
      { id: '22222222-2222-3333-4444-555555555555', title: 'Comprar leche', notes: 'descremada', status: 'pending' },
    ];
    profileMock.listReminders.mockResolvedValue(reminders as never);

    const listed = await new ReminderListTool(profileMock as never).execute({ query: 'leche' }, ctx('llm'));
    expect(listed.count).toBe(1);
    expect(listed.reminders[0]!.id).toBe('22222222-2222-3333-4444-555555555555');

    await new ReminderUpdateTool(profileMock as never).execute(
      { currentTitle: 'Gestionar tareas de proyectos', title: 'Gestionar tareas del proyecto para Jarvis' },
      ctx('llm'),
    );
    expect(profileMock.updateReminder).toHaveBeenLastCalledWith(
      USER,
      '11111111-2222-3333-4444-555555555555',
      { title: 'Gestionar tareas del proyecto para Jarvis' },
      'assistant',
    );

    await new ReminderDeleteTool(profileMock as never).execute({ title: 'comprar leche' }, ctx('llm'));
    expect(profileMock.deleteReminder).toHaveBeenLastCalledWith(
      USER,
      '22222222-2222-3333-4444-555555555555',
      'assistant',
    );
  });

  it('knowledge.delete_note preserves non-note sourceType from stored documents', async () => {
    profileMock.listKnowledgeDocuments.mockResolvedValueOnce([
      { sourceType: 'project_doc', sourceKey: 'gdrive:abc', title: 'Arquitectura' },
    ] as never);
    const res = await new KnowledgeDeleteNoteTool(profileMock as never).execute({ title: 'Arquitectura' }, ctx('llm'));
    expect(profileMock.deleteKnowledgeDocument).toHaveBeenLastCalledWith(
      USER,
      { sourceType: 'project_doc', sourceKey: 'gdrive:abc' },
      'assistant',
    );
    expect(res).toEqual({ deleted: true, sourceType: 'project_doc', sourceKey: 'gdrive:abc' });
  });

  it('memory.update and memory.forget resolve fuzzy memory content without requiring UUID', async () => {
    const memories = [
      { id: 'aaaa1111-2222-3333-4444-555555555555', content: 'Prefiero responder en español rioplatense' },
      { id: 'bbbb1111-2222-3333-4444-555555555555', content: 'Servidor principal usa Ubuntu 26.04' },
    ];
    profileMock.listMemories.mockResolvedValue(memories as never);

    await new MemoryUpdateTool(profileMock as never).execute(
      { currentContent: 'español rioplatense', status: 'outdated' },
      ctx('llm'),
    );
    expect(profileMock.updateMemory).toHaveBeenLastCalledWith(
      USER,
      'aaaa1111-2222-3333-4444-555555555555',
      expect.objectContaining({ status: 'outdated' }),
      'assistant',
    );

    await new MemoryForgetTool(profileMock as never).execute({ content: 'Ubuntu 26.04' }, ctx('llm'));
    expect(profileMock.deleteMemory).toHaveBeenLastCalledWith(
      USER,
      'bbbb1111-2222-3333-4444-555555555555',
      'assistant',
    );
  });

  it('knowledge.list, knowledge.read and knowledge.save_note support sourceType/sourceKey', async () => {
    profileMock.listKnowledgeDocuments.mockResolvedValueOnce([
      { sourceType: 'note', sourceKey: 'note:1', title: 'Nota vieja' },
      { sourceType: 'project_doc', sourceKey: 'gdrive:abc', title: 'Arquitectura' },
    ] as never);
    const listed = await new KnowledgeListTool(profileMock as never).execute({ sourceType: 'project_doc' }, ctx('llm'));
    expect(listed.count).toBe(1);
    expect(listed.documents[0]?.sourceKey).toBe('gdrive:abc');

    profileMock.listKnowledgeDocuments.mockResolvedValueOnce([
      { sourceType: 'project_doc', sourceKey: 'gdrive:abc', title: 'Arquitectura' },
    ] as never);
    const read = await new KnowledgeReadTool(profileMock as never).execute({ title: 'arquitectura' }, ctx('llm'));
    expect(read.content).toBe('Contenido completo');
    expect(profileMock.getKnowledgeDocument).toHaveBeenLastCalledWith(USER, {
      sourceType: 'project_doc',
      sourceKey: 'gdrive:abc',
    });

    await new KnowledgeSaveNoteTool(profileMock as never).execute(
      { title: 'Arquitectura v2', content: 'Actualizado', sourceType: 'project_doc', sourceKey: 'gdrive:abc' },
      ctx('llm'),
    );
    expect(profileMock.upsertKnowledgeDocument).toHaveBeenLastCalledWith(
      USER,
      {
        title: 'Arquitectura v2',
        content: 'Actualizado',
        project: undefined,
        sourceType: 'project_doc',
        sourceKey: 'gdrive:abc',
      },
      'assistant',
    );
  });
});
