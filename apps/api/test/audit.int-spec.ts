import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { Request, Response } from 'express';
import { AuditQueryService } from '../src/audit/audit-query.service.js';
import { AuditModule } from '../src/audit/audit.module.js';
import { AuditService } from '../src/audit/audit.service.js';
import { requestContextMiddleware } from '../src/common/request-context.js';
import { AppConfigModule } from '../src/config/app-config.module.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PrismaService } from '../src/database/prisma.service.js';

describe('Audit (integration, PostgreSQL)', () => {
  let prisma: PrismaService;
  let audit: AuditService;
  let query: AuditQueryService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, DatabaseModule, AuditModule],
    }).compile();
    prisma = moduleRef.get(PrismaService);
    audit = moduleRef.get(AuditService);
    query = moduleRef.get(AuditQueryService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Unique per test so tests never depend on rows written by others.
  const uniqueAction = () => `test.r${randomUUID().replace(/-/g, '')}`;

  const recordOne = (action: string, outcome: 'success' | 'denied' = 'success', userId?: string) =>
    audit.record({
      actor: userId ? { type: 'user', userId } : { type: 'system' },
      action,
      outcome,
    });

  it('persists a sanitized event with the request id of the current HTTP request', async () => {
    const res = { setHeader: vi.fn() } as unknown as Response;
    const event = await new Promise<Awaited<ReturnType<AuditService['record']>>>((resolve, reject) => {
      requestContextMiddleware({} as Request, res, () => {
        audit
          .record({
            actor: { type: 'user', userId: randomUUID() },
            action: 'auth.login',
            outcome: 'denied',
            target: { type: 'user', id: 'miguel' },
            metadata: { reason: 'bad_password', password: 'hunter2' },
            ipAddress: '100.64.0.10',
          })
          .then(resolve, reject);
      });
    });

    const stored = await prisma.auditEvent.findUniqueOrThrow({ where: { id: event.id } });
    const [, requestId] = (res.setHeader as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string];
    expect(stored).toMatchObject({
      action: 'auth.login',
      outcome: 'denied',
      targetType: 'user',
      targetId: 'miguel',
      metadata: { reason: 'bad_password', password: '[REDACTED]' },
      ipAddress: '100.64.0.10',
      requestId,
    });
  });

  describe('append-only enforcement', () => {
    it.each([
      ['UPDATE', (id: string) => prisma.$executeRaw`UPDATE audit_events SET outcome = 'success' WHERE id = ${id}::uuid`],
      ['DELETE', (id: string) => prisma.$executeRaw`DELETE FROM audit_events WHERE id = ${id}::uuid`],
      ['TRUNCATE', () => prisma.$executeRaw`TRUNCATE audit_events`],
      [
        'Prisma update',
        (id: string) => prisma.auditEvent.update({ where: { id }, data: { outcome: 'success' } }),
      ],
      ['Prisma deleteMany', () => prisma.auditEvent.deleteMany({})],
    ])('rejects %s and leaves the row unchanged', async (_name, attempt) => {
      const event = await recordOne(uniqueAction(), 'denied');

      await expect(attempt(event.id)).rejects.toThrow(/append-only/);

      await expect(
        prisma.auditEvent.findUniqueOrThrow({ where: { id: event.id } }),
      ).resolves.toMatchObject({ outcome: 'denied' });
    });
  });

  describe('AuditQueryService.list', () => {
    it('filters and paginates newest first without gaps or duplicates', async () => {
      const action = uniqueAction();
      const created = [];
      for (let i = 0; i < 5; i++) created.push(await recordOne(action));
      await recordOne(uniqueAction()); // other action: must not appear

      const first = await query.list({ action, limit: 2 });
      const second = await query.list({ action, limit: 2, cursor: first.nextCursor ?? undefined });
      const third = await query.list({ action, limit: 2, cursor: second.nextCursor ?? undefined });

      const ids = [...first.items, ...second.items, ...third.items].map((e) => e.id);
      expect(ids).toHaveLength(5);
      expect(new Set(ids)).toEqual(new Set(created.map((e) => e.id)));
      expect(ids).toEqual([...ids].sort().reverse());
      expect(third.nextCursor).toBeNull();
      expect(typeof first.items[0]?.occurredAt).toBe('string');
    });

    it('filters by outcome, actor and time range', async () => {
      const action = uniqueAction();
      const userId = randomUUID();
      const denied = await recordOne(action, 'denied', userId);
      await recordOne(action, 'success', userId);
      await recordOne(action, 'denied');

      const byActorAndOutcome = await query.list({ action, actorUserId: userId, outcome: 'denied' });
      expect(byActorAndOutcome.items.map((e) => e.id)).toEqual([denied.id]);

      const future = new Date(Date.now() + 60_000).toISOString();
      await expect(query.list({ action, from: future })).resolves.toEqual({ items: [], nextCursor: null });
    });
  });
});
