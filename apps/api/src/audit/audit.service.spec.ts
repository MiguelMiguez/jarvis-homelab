import type { PrismaService } from '../database/prisma.service.js';
import { AuditService } from './audit.service.js';

function setup(create = vi.fn().mockResolvedValue({ id: 'evt' })) {
  const prisma = { auditEvent: { create } } as unknown as PrismaService;
  return { service: new AuditService(prisma), create };
}

describe('AuditService.record', () => {
  it.each(['login', 'Auth.Login', 'auth.', 'auth..login', 'auth.login;drop', `a.${'b'.repeat(130)}`])(
    'rejects invalid action name %s without writing',
    async (action) => {
      const { service, create } = setup();

      await expect(
        service.record({ actor: { type: 'system' }, action, outcome: 'success' }),
      ).rejects.toThrow('Invalid audit action name');
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('maps actor, sanitizes metadata and drops invalid IP addresses', async () => {
    const { service, create } = setup();

    await service.record({
      actor: { type: 'user', userId: '0193f1b2-0000-7000-8000-000000000001' },
      action: 'auth.login',
      outcome: 'denied',
      metadata: { username: 'miguel', password: 'hunter2' },
      ipAddress: 'not-an-ip',
    });

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorType: 'user',
        actorUserId: '0193f1b2-0000-7000-8000-000000000001',
        metadata: { username: 'miguel', password: '[REDACTED]' },
        ipAddress: null,
        requestId: null,
      }),
    });
  });

  it('propagates storage failures so privileged callers can fail closed', async () => {
    const { service } = setup(vi.fn().mockRejectedValue(new Error('db down')));

    await expect(
      service.record({ actor: { type: 'system' }, action: 'system.startup', outcome: 'success' }),
    ).rejects.toThrow('db down');
  });
});
