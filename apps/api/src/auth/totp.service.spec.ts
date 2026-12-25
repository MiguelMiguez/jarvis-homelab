import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import type { AuditService } from '../audit/audit.service.js';
import type { AppConfigService } from '../config/app-config.service.js';
import type { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PasswordService } from './password.service.js';
import {
  encryptTotpSecret,
  generateTotp,
  generateTotpSecret,
  hashRecoveryCode,
} from './totp.crypto.js';
import { TotpService } from './totp.service.js';

const SESSION_SECRET = 'unit-test-session-secret-with-enough-entropy-123456';
const CLIENT = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

function createMocks() {
  const prisma = {
    user: {
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  const config = {
    session: { secret: SESSION_SECRET },
  };
  const passwords = {
    verify: vi.fn(),
  };
  const audit = {
    record: vi.fn().mockResolvedValue({}),
  };
  const service = new TotpService(
    prisma as unknown as PrismaService,
    config as unknown as AppConfigService,
    passwords as unknown as PasswordService,
    audit as unknown as AuditService,
  );
  return { service, prisma, passwords, audit };
}

describe('TotpService', () => {
  it('status reports disabled and 0 remaining when not enabled', async () => {
    const { service, prisma } = createMocks();
    prisma.user.findUniqueOrThrow.mockResolvedValue({
      totpEnabledAt: null,
      totpRecoveryHashes: null,
    });

    await expect(service.status('u1')).resolves.toEqual({
      enabled: false,
      enabledAt: null,
      recoveryCodesRemaining: 0,
    });
  });

  it('status reports enabled timestamp and remaining recovery codes count', async () => {
    const { service, prisma } = createMocks();
    const enabledAt = new Date('2026-12-25T12:00:00.000Z');
    prisma.user.findUniqueOrThrow.mockResolvedValue({
      totpEnabledAt: enabledAt,
      totpRecoveryHashes: ['a', 'b', 'c'],
    });

    await expect(service.status('u1')).resolves.toEqual({
      enabled: true,
      enabledAt: '2026-12-25T12:00:00.000Z',
      recoveryCodesRemaining: 3,
    });
  });

  it('setup refuses with ConflictException if TOTP is already enabled', async () => {
    const { service, prisma, audit } = createMocks();
    prisma.user.findUniqueOrThrow.mockResolvedValue({
      id: 'u1',
      totpEnabledAt: new Date(),
    });

    await expect(service.setup('u1', 'miguel', CLIENT)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('setup encrypts secret, clears recovery hashes, keeps totpEnabledAt null, and audits without secret', async () => {
    const { service, prisma, audit } = createMocks();
    prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u1', totpEnabledAt: null });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.setup('u1', 'miguel', CLIENT);

    expect(result.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(result.otpauthUri).toContain(`secret=${result.secret}`);
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', totpEnabledAt: null },
      data: {
        totpSecretEnc: expect.stringMatching(/^v1:/),
        totpEnabledAt: null,
        totpRecoveryHashes: Prisma.DbNull,
      },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.totp.setup',
        outcome: 'success',
      }),
    );
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(result.secret);
  });

  it('enable rejects missing pending secret or invalid code, and succeeds with valid TOTP', async () => {
    const { service, prisma, audit } = createMocks();

    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'u1',
      totpSecretEnc: null,
      totpEnabledAt: null,
    });
    await expect(service.enable('u1', '123456', CLIENT)).rejects.toBeInstanceOf(BadRequestException);

    const secret = generateTotpSecret();
    const enc = encryptTotpSecret(secret, SESSION_SECRET);
    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'u1',
      totpSecretEnc: enc,
      totpEnabledAt: null,
    });
    await expect(service.enable('u1', '000000', CLIENT)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.totp.enable',
        outcome: 'failure',
        metadata: { reason: 'bad_totp' },
      }),
    );

    const validCode = generateTotp(secret);
    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'u1',
      totpSecretEnc: enc,
      totpEnabledAt: null,
    });
    prisma.user.updateMany.mockResolvedValueOnce({ count: 1 });

    const enabled = await service.enable('u1', validCode, CLIENT);
    expect(enabled.enabled).toBe(true);
    expect(enabled.recoveryCodes).toHaveLength(8);
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', totpEnabledAt: null, totpSecretEnc: enc },
      data: {
        totpEnabledAt: expect.any(Date),
        totpRecoveryHashes: expect.arrayContaining([expect.stringMatching(/^[0-9a-f]{64}$/)]),
      },
    });
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(enabled.recoveryCodes[0]!);
  });

  it('verifyForUser accepts valid TOTP and consumes recovery codes atomically (single-use)', async () => {
    const { service, prisma } = createMocks();
    const secret = generateTotpSecret();
    const enc = encryptTotpSecret(secret, SESSION_SECRET);
    const code1 = 'AAAA-1111';
    const code2 = 'BBBB-2222';
    const hashes = [hashRecoveryCode(code1, SESSION_SECRET), hashRecoveryCode(code2, SESSION_SECRET)];
    const user = {
      id: 'u1',
      totpSecretEnc: enc,
      totpEnabledAt: new Date(),
      totpRecoveryHashes: hashes,
    };

    // Valid TOTP does not touch recovery hashes
    await expect(service.verifyForUser(user, generateTotp(secret))).resolves.toBe(true);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();

    // Recovery code succeeds when conditional update matches 1 row
    prisma.user.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(service.verifyForUser(user, 'aaaa1111')).resolves.toBe(true);
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'u1',
        totpEnabledAt: { not: null },
        totpRecoveryHashes: { equals: hashes },
      },
      data: {
        totpRecoveryHashes: [hashes[1]],
      },
    });

    // Concurrent replay returns false when conditional update matches 0 rows
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.verifyForUser(user, code1)).resolves.toBe(false);
  });

  it('disable requires TOTP enabled, valid password, and valid TOTP/recovery code', async () => {
    const { service, prisma, passwords, audit } = createMocks();
    const secret = generateTotpSecret();
    const enc = encryptTotpSecret(secret, SESSION_SECRET);
    const enabledUser = {
      id: 'u1',
      passwordHash: 'hash',
      totpSecretEnc: enc,
      totpEnabledAt: new Date(),
      totpRecoveryHashes: [],
    };

    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({ ...enabledUser, totpEnabledAt: null });
    await expect(service.disable('u1', 'pw', '123456', CLIENT)).rejects.toBeInstanceOf(BadRequestException);

    prisma.user.findUniqueOrThrow.mockResolvedValueOnce(enabledUser);
    passwords.verify.mockResolvedValueOnce(false);
    await expect(service.disable('u1', 'bad', generateTotp(secret), CLIENT)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    prisma.user.findUniqueOrThrow.mockResolvedValueOnce(enabledUser);
    passwords.verify.mockResolvedValueOnce(true);
    await expect(service.disable('u1', 'good', '000000', CLIENT)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    prisma.user.findUniqueOrThrow.mockResolvedValueOnce(enabledUser);
    passwords.verify.mockResolvedValueOnce(true);
    prisma.user.update.mockResolvedValueOnce({});
    await service.disable('u1', 'good', generateTotp(secret), CLIENT);

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: {
        totpSecretEnc: null,
        totpEnabledAt: null,
        totpRecoveryHashes: Prisma.DbNull,
      },
    });
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'auth.totp.disable',
        outcome: 'success',
      }),
    );
  });
});
