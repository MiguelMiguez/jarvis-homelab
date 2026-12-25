import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PasswordService } from './password.service.js';
import type { SessionClientInfo } from './sessions.service.js';
import {
  buildOtpauthUri,
  consumeRecoveryCode,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotp,
} from './totp.crypto.js';

const RECOVERY_CODE_COUNT = 8;

export interface TotpStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
}

export interface TotpSetupResult {
  secret: string;
  otpauthUri: string;
}

export interface TotpEnableResult {
  enabled: boolean;
  recoveryCodes: string[];
}

export interface TotpUserFields {
  id: string;
  totpSecretEnc: string | null;
  totpEnabledAt: Date | null;
  totpRecoveryHashes: Prisma.JsonValue;
}

function readRecoveryHashes(value: Prisma.JsonValue): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

/**
 * TOTP 2FA enrollment, verification and removal (ADR-0013).
 * Secrets are encrypted with AES-256-GCM using a key derived from SESSION_SECRET via HKDF.
 * Recovery codes are stored only as HKDF-keyed HMAC-SHA256 hashes and consumed atomically.
 */
@Injectable()
export class TotpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async status(userId: string): Promise<TotpStatus> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { totpEnabledAt: true, totpRecoveryHashes: true },
    });
    const enabled = user.totpEnabledAt !== null;
    return {
      enabled,
      enabledAt: user.totpEnabledAt ? user.totpEnabledAt.toISOString() : null,
      recoveryCodesRemaining: enabled ? readRecoveryHashes(user.totpRecoveryHashes).length : 0,
    };
  }

  async setup(userId: string, username: string, client: SessionClientInfo): Promise<TotpSetupResult> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, totpEnabledAt: true },
    });
    if (user.totpEnabledAt !== null) {
      throw new ConflictException('totp_already_enabled');
    }

    const secret = generateTotpSecret();
    const totpSecretEnc = encryptTotpSecret(secret, this.config.session.secret);

    const updated = await this.prisma.user.updateMany({
      where: { id: userId, totpEnabledAt: null },
      data: {
        totpSecretEnc,
        totpEnabledAt: null,
        totpRecoveryHashes: Prisma.DbNull,
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException('totp_already_enabled');
    }

    await this.audit.record({
      actor: { type: 'user', userId },
      action: 'auth.totp.setup',
      outcome: 'success',
      target: { type: 'user', id: userId },
      ipAddress: client.ipAddress,
    });

    return {
      secret,
      otpauthUri: buildOtpauthUri(username, secret),
    };
  }

  async enable(userId: string, code: string, client: SessionClientInfo): Promise<TotpEnableResult> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, totpSecretEnc: true, totpEnabledAt: true },
    });
    if (user.totpEnabledAt !== null) {
      throw new ConflictException('totp_already_enabled');
    }
    if (!user.totpSecretEnc) {
      throw new BadRequestException('totp_not_configured');
    }

    const secret = decryptTotpSecret(user.totpSecretEnc, this.config.session.secret);
    if (!verifyTotp(secret, code)) {
      await this.audit.record({
        actor: { type: 'user', userId },
        action: 'auth.totp.enable',
        outcome: 'failure',
        target: { type: 'user', id: userId },
        metadata: { reason: 'bad_totp' },
        ipAddress: client.ipAddress,
      });
      throw new UnauthorizedException('Invalid TOTP code');
    }

    const recoveryCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT);
    const recoveryHashes = recoveryCodes.map((rc) => hashRecoveryCode(rc, this.config.session.secret));
    const enabledAt = new Date();

    const updated = await this.prisma.user.updateMany({
      where: { id: userId, totpEnabledAt: null, totpSecretEnc: user.totpSecretEnc },
      data: {
        totpEnabledAt: enabledAt,
        totpRecoveryHashes: recoveryHashes,
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException('totp_already_enabled');
    }

    await this.audit.record({
      actor: { type: 'user', userId },
      action: 'auth.totp.enable',
      outcome: 'success',
      target: { type: 'user', id: userId },
      metadata: { recoveryCodesCount: recoveryCodes.length },
      ipAddress: client.ipAddress,
    });

    return {
      enabled: true,
      recoveryCodes,
    };
  }

  /**
   * Verifies a 6-digit TOTP code OR consumes a single-use recovery code atomically.
   * Conditional update ensures a recovery code cannot be used twice by concurrent requests.
   */
  async verifyForUser(user: TotpUserFields, code: string): Promise<boolean> {
    if (user.totpEnabledAt === null || !user.totpSecretEnc) {
      return false;
    }

    const trimmed = code.trim();
    if (trimmed.length === 0) {
      return false;
    }

    const secret = decryptTotpSecret(user.totpSecretEnc, this.config.session.secret);
    if (verifyTotp(secret, trimmed)) {
      return true;
    }

    const hashes = readRecoveryHashes(user.totpRecoveryHashes);
    if (hashes.length === 0) {
      return false;
    }

    const consumed = consumeRecoveryCode(trimmed, hashes, this.config.session.secret);
    if (!consumed.matched) {
      return false;
    }

    const updated = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        totpEnabledAt: { not: null },
        totpRecoveryHashes: { equals: hashes },
      },
      data: {
        totpRecoveryHashes: consumed.remainingHashes,
      },
    });
    return updated.count === 1;
  }

  async disable(
    userId: string,
    password: string,
    code: string,
    client: SessionClientInfo,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        passwordHash: true,
        totpSecretEnc: true,
        totpEnabledAt: true,
        totpRecoveryHashes: true,
      },
    });

    if (user.totpEnabledAt === null) {
      throw new BadRequestException('totp_not_enabled');
    }

    const passwordValid = await this.passwords.verify(user.passwordHash, password);
    if (!passwordValid) {
      await this.audit.record({
        actor: { type: 'user', userId },
        action: 'auth.totp.disable',
        outcome: 'failure',
        target: { type: 'user', id: userId },
        metadata: { reason: 'bad_password' },
        ipAddress: client.ipAddress,
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    const codeValid = await this.verifyForUser(user, code);
    if (!codeValid) {
      await this.audit.record({
        actor: { type: 'user', userId },
        action: 'auth.totp.disable',
        outcome: 'failure',
        target: { type: 'user', id: userId },
        metadata: { reason: 'bad_totp' },
        ipAddress: client.ipAddress,
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        totpSecretEnc: null,
        totpEnabledAt: null,
        totpRecoveryHashes: Prisma.DbNull,
      },
    });

    await this.audit.record({
      actor: { type: 'user', userId },
      action: 'auth.totp.disable',
      outcome: 'success',
      target: { type: 'user', id: userId },
      ipAddress: client.ipAddress,
    });
  }
}
