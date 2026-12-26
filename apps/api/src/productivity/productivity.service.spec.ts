import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { ProductivityService, normalizeTags, slugifyProjectName } from './productivity.service.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('ProductivityService', () => {
  const now = new Date('2026-12-26T12:00:00.000Z');

  it('normalizes project slugs and deduplicates tags', () => {
    expect(slugifyProjectName('Automatización Hogar 2026!')).toBe('automatizacion-hogar-2026');
    expect(normalizeTags(['  JARVIS ', 'jarvis', 'Roadmap', ''])).toEqual(['jarvis', 'roadmap']);
  });

  it('rejects linking a task to a foreign or unknown project', async () => {
    const prisma = {
      task: { count: vi.fn(async () => 0) },
      project: { findFirst: vi.fn(async () => null) },
    };
    const service = new ProductivityService(
      prisma as never,
      { record: vi.fn() } as never,
      {} as never,
      { configured: false } as never,
    );

    await expect(service.createTask(USER, { title: 'Test', projectId: 'missing' })).rejects.toThrow(NotFoundException);
  });

  it('sets completedAt when marking a task done and clears it when reopening', async () => {
    const existing: Record<string, unknown> = {
      id: 't-1',
      userId: USER.id,
      projectId: null,
      title: 'Revisar backup',
      notes: null,
      status: 'todo',
      priority: 'medium',
      dueAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const prisma = {
      task: {
        findFirst: vi.fn(async () => existing),
        update: vi.fn(async ({ data }) => ({ ...existing, ...data, project: null })),
      },
    };
    const audit = { record: vi.fn(async () => undefined) };
    const service = new ProductivityService(prisma as never, audit as never, {} as never, { configured: false } as never);

    const done = await service.updateTask(USER, 't-1', { status: 'done' });
    expect(done.status).toBe('done');
    expect(done.completedAt).not.toBeNull();

    prisma.task.findFirst.mockResolvedValueOnce({ ...existing, status: 'done', completedAt: now });
    const reopened = await service.updateTask(USER, 't-1', { status: 'todo' });
    expect(reopened.completedAt).toBeNull();
  });

  it('auto-indexes created notes into local RAG and removes them on delete', async () => {
    const noteRow = {
      id: 'n-1',
      userId: USER.id,
      projectId: 'p-1',
      title: 'Runbook GPU',
      content: 'Ajustar keep_alive en Ollama.',
      tags: ['gpu'],
      pinned: true,
      createdAt: now,
      updatedAt: now,
      project: { name: 'JARVIS' },
    };
    const prisma = {
      note: {
        count: vi.fn(async () => 0),
        create: vi.fn(async () => noteRow),
        deleteMany: vi.fn(async () => ({ count: 1 })),
      },
      project: { findFirst: vi.fn(async () => ({ id: 'p-1' })) },
    };
    const profile = {
      upsertKnowledgeDocument: vi.fn(async () => ({ chunkCount: 1 })),
      deleteKnowledgeDocument: vi.fn(async () => undefined),
    };
    const audit = { record: vi.fn(async () => undefined) };
    const service = new ProductivityService(prisma as never, audit as never, profile as never, { configured: false } as never);

    await service.createNote(USER, { title: 'Runbook GPU', content: 'Ajustar keep_alive en Ollama.', projectId: 'p-1', tags: ['GPU'], pinned: true });
    expect(profile.upsertKnowledgeDocument).toHaveBeenCalledWith(
      USER,
      {
        sourceType: 'note',
        sourceKey: 'note:n-1',
        title: 'Runbook GPU',
        content: 'Ajustar keep_alive en Ollama.',
        project: 'JARVIS',
      },
      'user',
    );

    await service.deleteNote(USER, 'n-1');
    expect(profile.deleteKnowledgeDocument).toHaveBeenCalledWith(
      USER,
      { sourceType: 'note', sourceKey: 'note:n-1' },
      'user',
    );
  });

  it('builds a unified agenda merging overdue/upcoming tasks, reminders, and HA calendar events', async () => {
    const prisma = {
      task: {
        findMany: vi.fn(async () => [
          {
            id: 't-over',
            userId: USER.id,
            projectId: null,
            title: 'Vencida',
            notes: null,
            status: 'todo',
            priority: 'medium',
            dueAt: new Date('2026-12-25T12:00:00.000Z'),
            completedAt: null,
            createdAt: now,
            updatedAt: now,
            project: null,
          },
          {
            id: 't-up',
            userId: USER.id,
            projectId: null,
            title: 'Urgente sin fecha',
            notes: null,
            status: 'todo',
            priority: 'urgent',
            dueAt: null,
            completedAt: null,
            createdAt: now,
            updatedAt: now,
            project: null,
          },
        ]),
      },
      reminder: {
        findMany: vi.fn(async () => [
          { id: 'r-1', title: 'Llamar técnico', notes: null, dueAt: new Date('2026-12-27T12:00:00.000Z') },
        ]),
      },
    };
    const ha = {
      configured: true,
      getAllCalendarEvents: vi.fn(async () => ({
        calendars: [],
        events: [
          { summary: 'Reunión', start: '2026-12-27T14:00:00Z', end: '2026-12-27T15:00:00Z', calendarId: 'cal.1', calendarName: 'Trabajo' },
        ],
      })),
    };

    const service = new ProductivityService(prisma as never, { record: vi.fn() } as never, {} as never, ha as never);
    const agenda = await service.getAgenda(USER, 7, now);

    expect(agenda.overdueTasks.map((t) => t.id)).toEqual(['t-over']);
    expect(agenda.upcomingTasks.map((t) => t.id)).toEqual(['t-up']);
    expect(agenda.pendingReminders).toHaveLength(1);
    expect(agenda.calendarAvailable).toBe(true);
    expect(agenda.calendarEvents).toHaveLength(1);
  });
});
