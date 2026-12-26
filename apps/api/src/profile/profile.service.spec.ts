import { BadRequestException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import type { AuditEntry } from '../audit/audit.types.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { isValidLocale } from './locale.js';
import {
  MAX_KNOWLEDGE_DOCS_PER_USER,
  MAX_MEMORIES_PER_USER,
  MAX_PENDING_REMINDERS_PER_USER,
  ProfileService,
} from './profile.service.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'member',
};

function setup({
  memoryCount = 0,
  totalMemoryCount,
  pendingCount = 0,
  activeSnapshot = [] as { id: string; content: string; category: string; kind: string; project: string | null }[],
  distinctDocsCount = 0,
  existingSameDocCount = 0,
  existingOtherChunks = 0,
  embeddingEnabled = false,
}: {
  memoryCount?: number;
  totalMemoryCount?: number;
  pendingCount?: number;
  activeSnapshot?: { id: string; content: string; category: string; kind: string; project: string | null }[];
  distinctDocsCount?: number;
  existingSameDocCount?: number;
  existingOtherChunks?: number;
  embeddingEnabled?: boolean;
} = {}) {
  const effectiveTotalMemoryCount = totalMemoryCount ?? memoryCount;
  const now = new Date();
  const calls: string[] = [];
  const tx = {
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push(`lock:${strings.join('?')}:${values.join(',')}`);
      return 1;
    }),
    userMemory: {
      count: vi.fn(async (args?: { where?: { status?: string } }) => {
        if (args?.where?.status === 'active') {
          calls.push('memory.count');
          return memoryCount;
        }
        return effectiveTotalMemoryCount;
      }),
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id })),
      findMany: vi.fn(async () => activeSnapshot),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
        id: where.id,
        ...data,
      })),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.push('memory.create');
        return {
          id: 'm-new',
          userId: USER.id,
          category: 'general',
          kind: 'fact',
          status: 'active',
          project: null,
          sourceDetail: null,
          supersededById: null,
          source: 'user',
          createdAt: now,
          updatedAt: now,
          ...data,
        };
      }),
    },
    knowledgeChunk: {
      count: vi.fn(async (args?: { where?: { NOT?: unknown } }) =>
        args?.where?.NOT ? existingOtherChunks : existingSameDocCount,
      ),
      groupBy: vi.fn(async () => Array.from({ length: distinctDocsCount }, (_, i) => ({ sourceKey: `doc-${i}` }))),
      deleteMany: vi.fn(async () => ({ count: existingSameDocCount })),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: `c-${data.chunkIndex}`,
        createdAt: now,
        updatedAt: now,
        ...data,
      })),
    },
    reminder: {
      count: vi.fn(async () => {
        calls.push('reminder.count');
        return pendingCount;
      }),
      create: vi.fn(async ({ data }: { data: { title: string; notes: string | null; dueAt: Date } }) => {
        calls.push('reminder.create');
        return { id: 'r1', userId: USER.id, ...data, status: 'pending', createdAt: now, completedAt: null };
      }),
    },
  };
  const prisma = {
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => []),
    userProfile: {
      findUnique: vi.fn(async () => null),
      upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
        id: 'p1',
        ...create,
        updatedAt: now,
      })),
    },
    userMemory: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        userId: USER.id,
        category: 'general',
        kind: 'fact',
        status: 'active',
        project: null,
        sourceDetail: null,
        supersededById: null,
        content: 'old',
        source: 'user',
        createdAt: now,
        updatedAt: now,
      })),
      findMany: vi.fn(async () => []),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
        id: where.id,
        userId: USER.id,
        category: 'general',
        kind: 'fact',
        status: 'active',
        project: null,
        sourceDetail: null,
        supersededById: null,
        content: 'old',
        source: 'user',
        createdAt: now,
        updatedAt: now,
        ...data,
      })),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    knowledgeChunk: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 2 })),
    },
    reminder: {
      findFirst: vi.fn(async () => ({ id: 'r1', status: 'pending', completedAt: null })),
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({
        id: 'r1',
        title: 't',
        notes: null,
        dueAt: now,
        status: 'completed',
        createdAt: now,
        completedAt: now,
      })),
    },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => {
      calls.push('tx.begin');
      const result = await fn(tx);
      calls.push('tx.commit');
      return result;
    }),
  };
  const audit = { record: vi.fn(async (_entry: AuditEntry) => ({})) };
  const embedding = {
    enabled: embeddingEnabled,
    model: embeddingEnabled ? 'nomic-embed-text' : null,
    embed: vi.fn(async () => (embeddingEnabled ? { model: 'nomic-embed-text', vector: [0.1, 0.2] } : null)),
  };
  const service = new ProfileService(prisma as never, audit as never, embedding as never);
  return { service, prisma, tx, audit, embedding, calls };
}

describe('ProfileService', () => {
  describe('locale validation', () => {
    it('accepts well-formed, supported BCP 47 tags and rejects the rest', () => {
      expect(isValidLocale('es-AR')).toBe(true);
      expect(isValidLocale('en-US')).toBe(true);
      expect(isValidLocale('x!')).toBe(false);
      expect(isValidLocale('es_AR')).toBe(false);
      expect(isValidLocale('')).toBe(false);
    });

    it('refuses to store an invalid locale', async () => {
      const { service, prisma } = setup();
      await expect(service.updateProfile(USER, { locale: 'x!' })).rejects.toThrow(
        new BadRequestException('Invalid BCP 47 locale'),
      );
      expect(prisma.userProfile.upsert).not.toHaveBeenCalled();

      await expect(service.updateProfile(USER, { locale: 'en-US' })).resolves.toMatchObject({ locale: 'en-US' });
    });
  });

  describe('per-user limits and enriched memory lifecycle', () => {
    it('counts and creates a memory inside one transaction holding a per-user advisory lock', async () => {
      const { service, calls, audit } = setup();

      await service.createMemory(USER, { content: ' Le gusta el café ' }, 'assistant');

      expect(calls).toEqual([
        'tx.begin',
        `lock:SELECT pg_advisory_xact_lock(hashtext(?::text)):user_memory:${USER.id}`,
        'memory.count',
        'memory.create',
        'tx.commit',
      ]);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          actor: { type: 'user', userId: USER.id },
          action: 'memory.create',
          metadata: expect.objectContaining({ category: 'general', kind: 'fact', source: 'assistant', via: 'assistant' }),
        }),
      );
    });

    it('derives kind=decision for decision category and marks superseded memory outdated', async () => {
      const { service, tx } = setup({ memoryCount: MAX_MEMORIES_PER_USER });

      const created = await service.createMemory(USER, {
        category: 'decision',
        project: 'jarvis',
        content: 'Elegimos pgvector sobre PostgreSQL 17',
        supersedesId: '01950000-0000-7000-8000-000000000099',
      });

      expect(created.kind).toBe('decision');
      expect(created.project).toBe('jarvis');
      expect(tx.userMemory.update).toHaveBeenCalledWith({
        where: { id: '01950000-0000-7000-8000-000000000099' },
        data: { status: 'outdated', supersededById: created.id },
      });
    });

    it('reports potentialConflicts when a similar active memory exists in the same scope', async () => {
      const { service } = setup({
        activeSnapshot: [
          {
            id: 'm-old',
            category: 'decision',
            kind: 'decision',
            project: 'jarvis',
            content: 'Usar pgvector sobre PostgreSQL 17 para RAG local',
          },
        ],
      });

      const created = await service.createMemory(USER, {
        category: 'decision',
        project: 'jarvis',
        content: 'Usar pgvector sobre PostgreSQL 17 para RAG',
      });

      expect(created.potentialConflicts).toHaveLength(1);
      expect(created.potentialConflicts?.[0]?.id).toBe('m-old');
    });

    it('updates memory status/content and throws 404 when missing', async () => {
      const { service, prisma, audit } = setup();
      const updated = await service.updateMemory(USER, 'm1', { status: 'outdated' }, 'assistant');
      expect(updated.status).toBe('outdated');
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'memory.update', metadata: expect.objectContaining({ via: 'assistant', status: 'outdated' }) }),
      );

      prisma.userMemory.findFirst.mockResolvedValueOnce(null as never);
      await expect(service.updateMemory(USER, 'missing', { status: 'outdated' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects a memory past the limit without creating it', async () => {
      const { service, tx, audit } = setup({ memoryCount: MAX_MEMORIES_PER_USER });
      await expect(service.createMemory(USER, { content: 'x' })).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.userMemory.create).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('locks, counts pending and creates reminders in one transaction', async () => {
      const { service, calls, audit } = setup();

      await service.createReminder(USER, { title: 'Llamar', dueAt: '2026-12-23T09:00:00-03:00' }, 'assistant');

      expect(calls).toEqual([
        'tx.begin',
        `lock:SELECT pg_advisory_xact_lock(hashtext(?::text)):reminder:${USER.id}`,
        'reminder.count',
        'reminder.create',
        'tx.commit',
      ]);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'reminder.create', metadata: { via: 'assistant' } }),
      );
    });

    it('rejects a reminder past the pending limit without creating it', async () => {
      const { service, tx } = setup({ pendingCount: MAX_PENDING_REMINDERS_PER_USER });
      await expect(
        service.createReminder(USER, { title: 'x', dueAt: '2026-12-23T09:00:00-03:00' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.reminder.create).not.toHaveBeenCalled();
    });
  });

  describe('knowledge base (RAG)', () => {
    it('chunks, stores and audits an uploaded knowledge document', async () => {
      const { service, embedding, audit } = setup({ embeddingEnabled: true });
      const summary = await service.upsertKnowledgeDocument(
        USER,
        { title: 'Diseño de Red', project: 'jarvis', content: 'Caddy y Tailscale.\n\n'.repeat(60) },
        'user',
      );
      expect(summary.sourceKey).toBe('diseno-de-red');
      expect(summary.chunkCount).toBeGreaterThan(1);
      expect(embedding.embed).toHaveBeenCalled();
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'knowledge.upsert', metadata: expect.objectContaining({ project: 'jarvis' }) }),
      );
    });

    it('rejects a new document when the per-user document limit is reached', async () => {
      const { service } = setup({ distinctDocsCount: MAX_KNOWLEDGE_DOCS_PER_USER });
      await expect(
        service.upsertKnowledgeDocument(USER, { title: 'Extra', content: 'contenido' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('selective prompt context', () => {
    it('combines relevant memories and RAG chunks when queryText is passed', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            id: 'm1',
            category: 'decision',
            kind: 'decision',
            status: 'active',
            project: 'jarvis',
            source_detail: null,
            superseded_by_id: null,
            content: 'Usamos pgvector',
            source: 'user',
            created_at: new Date('2026-12-26T10:00:00Z'),
            updated_at: new Date('2026-12-26T10:00:00Z'),
          },
        ] as never)
        .mockResolvedValueOnce([
          {
            id: 'k1',
            source_type: 'note',
            source_key: 'rag',
            title: 'ADR-0026',
            project: 'jarvis',
            chunk_index: 0,
            content: 'PostgreSQL 17 con pgvector y búsqueda híbrida RRF.',
          },
        ] as never);

      const ctx = await service.getPromptContext(USER, '¿Qué usamos para RAG?');
      expect(ctx.memories.map((m) => m.id)).toEqual(['m1']);
      expect(ctx.knowledgeChunks).toEqual([
        {
          title: 'ADR-0026',
          sourceType: 'note',
          project: 'jarvis',
          content: 'PostgreSQL 17 con pgvector y búsqueda híbrida RRF.',
        },
      ]);
    });
  });

  describe('audit origin', () => {
    it('records via=user by default and via=assistant when a tool says so', async () => {
      const { service, audit } = setup();

      await service.deleteMemory(USER, 'm1');
      await service.deleteMemory(USER, 'm1', 'assistant');
      await service.updateReminder(USER, 'r1', { status: 'completed' }, 'assistant');

      expect(audit.record.mock.calls.map(([entry]) => [entry.action, entry.metadata])).toEqual([
        ['memory.delete', { via: 'user' }],
        ['memory.delete', { via: 'assistant' }],
        ['reminder.update', { status: 'completed', via: 'assistant' }],
      ]);
    });
  });

  describe('reminder notification reset', () => {
    const DUE = new Date('2026-12-23T12:00:00Z');
    type UpdateArgs = { data: Record<string, unknown> };

    async function updateWith(existingStatus: string, dto: Record<string, unknown>) {
      const { service, prisma } = setup();
      prisma.reminder.findFirst.mockResolvedValueOnce({
        id: 'r1',
        status: existingStatus,
        completedAt: null,
        dueAt: DUE,
      } as never);
      await service.updateReminder(USER, 'r1', dto as never);
      return (prisma.reminder.update.mock.calls[0] as unknown as [UpdateArgs])[0].data;
    }

    it('clears notifiedAt when dueAt changes or the reminder is reopened', async () => {
      expect(await updateWith('pending', { dueAt: '2026-12-24T12:00:00Z' })).toMatchObject({ notifiedAt: null });
      expect(await updateWith('completed', { status: 'pending' })).toMatchObject({ notifiedAt: null });
    });

    it('keeps notifiedAt when nothing relevant changes', async () => {
      expect(await updateWith('pending', { title: 'Otro título' })).not.toHaveProperty('notifiedAt');
      expect(await updateWith('pending', { dueAt: DUE.toISOString() })).not.toHaveProperty('notifiedAt');
      expect(await updateWith('pending', { status: 'completed' })).not.toHaveProperty('notifiedAt');
    });
  });
});
