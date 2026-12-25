import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { SESSION_TOUCH_INTERVAL_MS, type AuthContext } from './auth.constants.js';
import { generateSessionToken, hashSessionToken, isWellFormedSessionToken } from './session-token.js';

export interface SessionClientInfo {
  ipAddress?: string;
  userAgent?: string;
}

/** Server-side sessions (ADR-0013): revocable rows, only the token HMAC is stored. */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async create(userId: string, client: SessionClientInfo): Promise<{ token: string; expiresAt: Date }> {
    const token = generateSessionToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.config.session.ttlMs);
    await this.prisma.session.create({
      data: {
        userId,
        tokenHash: hashSessionToken(token, this.config.session.secret),
        createdAt: now,
        lastSeenAt: now,
        expiresAt,
        ipAddress: client.ipAddress ?? null,
        userAgent: client.userAgent?.slice(0, 512) ?? null,
      },
    });
    return { token, expiresAt };
  }

  /** Returns the auth context for a valid, active session token, or null. */
  async resolve(token: unknown, now = new Date()): Promise<AuthContext | null> {
    if (!isWellFormedSessionToken(token)) return null;

    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token, this.config.session.secret) },
      include: { user: true },
    });
    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      session.lastSeenAt.getTime() + this.config.session.idleTimeoutMs <= now.getTime() ||
      session.user.disabledAt !== null
    ) {
      return null;
    }

    if (now.getTime() - session.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
      await this.prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
    }

    const { user } = session;
    return {
      sessionId: session.id,
      reauthenticatedAt: session.reauthenticatedAt,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        totpEnabled: Boolean(user.totpEnabledAt),
      },
    };
  }

  async revoke(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async markReauthenticated(sessionId: string, at = new Date()): Promise<void> {
    await this.prisma.session.update({ where: { id: sessionId }, data: { reauthenticatedAt: at } });
  }
}
