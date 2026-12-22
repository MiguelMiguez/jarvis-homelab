import { BadRequestException } from '@nestjs/common';
import { vi } from 'vitest';
import type { AuditEntry } from '../audit/audit.types.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { isValidLocale } from './locale.js';
import { MAX_MEMORIES_PER_USER, MAX_PENDING_REMINDERS_PER_USER, ProfileService } from './profile.service.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'member',
};

function setup({ memoryCount = 0, pendingCount = 0 } = {}) {
  const now = new Date();
  const calls: string[] = [];
  const tx = {
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push(`lock:${strings.join('?')}:${values.join(',')}`);
      return 1;
    }),
    userMemory: {
      count: vi.fn(async () => {
        calls.push('memory.count');
        return memoryCount;
      }),
      create: vi.fn(async ({ data }: { data: { category: string; content: string; source: string } }) => {
        calls.push('memory.create');
        return { id: 'm1', userId: USER.id, ...data, createdAt: now, updatedAt: now };
      }),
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
    userProfile: {
      upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
        id: 'p1',
        ...create,
        updatedAt: now,
      })),
    },
    userMemory: { deleteMany: vi.fn(async () => ({ count: 1 })) },
    reminder: {
      findFirst: vi.fn(async () => ({ id: 'r1', status: 'pending', completedAt: null })),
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
  const service = new ProfileService(prisma as never, audit as never);
  return { service, prisma, tx, audit, calls };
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

  describe('per-user limits', () => {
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
          metadata: { category: 'general', source: 'assistant', via: 'assistant' },
        }),
      );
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
