import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../database/prisma.service.js';
import {
  ACCOUNT_LOCK_MS,
  MAX_FAILED_LOGINS,
  type AuthContext,
  type AuthenticatedUser,
} from './auth.constants.js';
import { LoginRateLimiter } from './login-rate-limiter.js';
import { PasswordService } from './password.service.js';
import { SessionsService, type SessionClientInfo } from './sessions.service.js';
import { TotpService } from './totp.service.js';
import { normalizeUsername } from './users.service.js';

const INVALID_CREDENTIALS = 'Invalid credentials';
const TOO_MANY_ATTEMPTS = 'Too many attempts, try again later';

export interface LoginResult {
  token: string;
  expiresAt: Date;
  user: AuthenticatedUser;
}

/**
 * Login, logout and step-up re-authentication. Every outcome is audited. Responses never reveal
 * whether a username exists: unknown user, wrong password and disabled account all answer 401,
 * and rate limit / account lock both answer 429.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionsService,
    private readonly totp: TotpService,
    private readonly limiter: LoginRateLimiter,
    private readonly audit: AuditService,
  ) {}

  async login(
    rawUsername: string,
    password: string,
    client: SessionClientInfo,
    totpCode?: string,
  ): Promise<LoginResult> {
    const username = normalizeUsername(rawUsername).slice(0, 64);
    const ip = client.ipAddress ?? 'unknown';
    const now = new Date();

    if (this.limiter.isBlocked(ip, username)) {
      await this.auditLogin('denied', username, client, { reason: 'rate_limited' });
      throw new HttpException(TOO_MANY_ATTEMPTS, HttpStatus.TOO_MANY_REQUESTS);
    }

    const user = await this.prisma.user.findUnique({ where: { username } });
    if (!user) {
      await this.passwords.verifyAgainstDummy(password);
      return this.failLogin(username, client, 'unknown_user');
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      await this.passwords.verifyAgainstDummy(password);
      this.limiter.recordFailure(ip, username);
      await this.auditLogin('denied', username, client, { reason: 'account_locked' }, user.id);
      throw new HttpException(TOO_MANY_ATTEMPTS, HttpStatus.TOO_MANY_REQUESTS);
    }

    const valid = await this.passwords.verify(user.passwordHash, password);
    if (!valid) {
      await this.registerFailedPassword(user.id, now);
      return this.failLogin(username, client, 'bad_password', user.id);
    }
    if (user.disabledAt) {
      return this.failLogin(username, client, 'user_disabled', user.id);
    }

    if (user.totpEnabledAt !== null) {
      if (!totpCode?.trim()) {
        await this.auditLogin('failure', username, client, { reason: 'totp_required' }, user.id);
        throw new UnauthorizedException({ code: 'totp_required', message: 'TOTP code required' });
      }
      const totpValid = await this.totp.verifyForUser(user, totpCode);
      if (!totpValid) {
        await this.registerFailedPassword(user.id, now);
        return this.failLogin(username, client, 'bad_totp', user.id);
      }
    }

    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
    }
    this.limiter.recordSuccess(username);

    const { token, expiresAt } = await this.sessions.create(user.id, client);
    await this.auditLogin('success', username, client, {}, user.id);
    return {
      token,
      expiresAt,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        totpEnabled: Boolean(user.totpEnabledAt),
      },
    };
  }

  async logout(auth: AuthContext, client: SessionClientInfo): Promise<void> {
    await this.sessions.revoke(auth.sessionId);
    await this.audit.record({
      actor: { type: 'user', userId: auth.user.id },
      action: 'auth.logout',
      outcome: 'success',
      target: { type: 'session', id: auth.sessionId },
      ipAddress: client.ipAddress,
    });
  }

  /** Step-up: re-enter the password (and TOTP if enabled) to unlock L2 actions for RECENT_AUTH_WINDOW_MS. */
  async reauthenticate(
    auth: AuthContext,
    password: string,
    client: SessionClientInfo,
    totpCode?: string,
  ): Promise<void> {
    const ip = client.ipAddress ?? 'unknown';
    const record = (outcome: 'success' | 'failure' | 'denied', reason?: string) =>
      this.audit.record({
        actor: { type: 'user', userId: auth.user.id },
        action: 'auth.reauthenticate',
        outcome,
        target: { type: 'session', id: auth.sessionId },
        metadata: reason ? { reason } : undefined,
        ipAddress: client.ipAddress,
      });

    if (this.limiter.isBlocked(ip, auth.user.username)) {
      await record('denied', 'rate_limited');
      throw new HttpException(TOO_MANY_ATTEMPTS, HttpStatus.TOO_MANY_REQUESTS);
    }

    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } });
    if (!(await this.passwords.verify(user.passwordHash, password))) {
      this.limiter.recordFailure(ip, auth.user.username);
      await record('failure', 'bad_password');
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (user.totpEnabledAt !== null) {
      if (!totpCode?.trim()) {
        await record('failure', 'totp_required');
        throw new UnauthorizedException({ code: 'totp_required', message: 'TOTP code required' });
      }
      const totpValid = await this.totp.verifyForUser(user, totpCode);
      if (!totpValid) {
        this.limiter.recordFailure(ip, auth.user.username);
        await record('failure', 'bad_totp');
        throw new UnauthorizedException(INVALID_CREDENTIALS);
      }
    }

    await this.sessions.markReauthenticated(auth.sessionId);
    await record('success');
  }

  private async registerFailedPassword(userId: string, now: Date): Promise<void> {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
    });
    if (updated.failedLoginCount >= MAX_FAILED_LOGINS) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { failedLoginCount: 0, lockedUntil: new Date(now.getTime() + ACCOUNT_LOCK_MS) },
      });
    }
  }

  private async failLogin(
    username: string,
    client: SessionClientInfo,
    reason: string,
    userId?: string,
  ): Promise<never> {
    this.limiter.recordFailure(client.ipAddress ?? 'unknown', username);
    await this.auditLogin('failure', username, client, { reason }, userId);
    throw new UnauthorizedException(INVALID_CREDENTIALS);
  }

  private auditLogin(
    outcome: 'success' | 'failure' | 'denied',
    username: string,
    client: SessionClientInfo,
    metadata: Record<string, unknown>,
    userId?: string,
  ) {
    return this.audit.record({
      // Before a successful login the requester is not authenticated: the system records it.
      actor: outcome === 'success' && userId ? { type: 'user', userId } : { type: 'system' },
      action: 'auth.login',
      outcome,
      target: { type: 'user', id: userId ?? username },
      metadata: { username, ...metadata },
      ipAddress: client.ipAddress,
    });
  }
}
