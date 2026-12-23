import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { FixedWindowLimiter } from '../common/fixed-window-limiter.js';
import { AppConfigService } from '../config/app-config.service.js';

/** Per source IP. Radarr/Sonarr send one call per import/upgrade, far below this. */
export const MEDIA_WEBHOOK_REQUESTS_PER_MINUTE = 30;
export const MEDIA_WEBHOOK_SECRET_HEADER = 'x-media-webhook-secret';
export const MEDIA_WEBHOOK_AUDIT_ACTION = 'media.webhook';

export type MediaWebhookDenyReason = 'rate_limited' | 'not_configured' | 'missing_secret' | 'invalid_secret';

/** Compares SHA-256 digests so neither the content nor the length of the secret leaks via timing. */
function secretsMatch(expected: string, provided: string): boolean {
  const a = createHash('sha256').update(expected, 'utf8').digest();
  const b = createHash('sha256').update(provided, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/**
 * Authenticates POST /webhooks/media before the body reaches the validation pipe: per-IP rate
 * limit (429 rate_limited), fail closed when MEDIA_WEBHOOK_SECRET is unset (503) and constant-time
 * secret check (401). Every denial is audited as `media.webhook` (no secrets in metadata).
 */
@Injectable()
export class MediaWebhookSecretGuard implements CanActivate {
  private readonly limiter = new FixedWindowLimiter(MEDIA_WEBHOOK_REQUESTS_PER_MINUTE, 60_000);
  // A flood beyond the limit must not turn into a flood of audit rows: one rate_limited event per IP and window.
  private readonly rateLimitedAuditLimiter = new FixedWindowLimiter(1, 60_000);

  constructor(
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const ip = req.ip ?? 'unknown';

    if (!this.limiter.tryConsume(ip)) {
      if (this.rateLimitedAuditLimiter.tryConsume(ip)) await this.recordDenied('rate_limited', req.ip);
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, code: 'rate_limited', message: 'Too many webhook requests, slow down' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const secret = this.config.media.webhookSecret;
    if (!secret) {
      await this.recordDenied('not_configured', req.ip);
      throw new ServiceUnavailableException('Media webhook is not configured');
    }

    const provided = req.headers[MEDIA_WEBHOOK_SECRET_HEADER];
    if (typeof provided !== 'string' || provided.length === 0) {
      await this.recordDenied('missing_secret', req.ip);
      throw new UnauthorizedException('Invalid webhook secret');
    }
    if (!secretsMatch(secret, provided)) {
      await this.recordDenied('invalid_secret', req.ip);
      throw new UnauthorizedException('Invalid webhook secret');
    }
    return true;
  }

  private async recordDenied(reason: MediaWebhookDenyReason, ipAddress: string | undefined): Promise<void> {
    await this.audit.record({
      actor: { type: 'system' },
      action: MEDIA_WEBHOOK_AUDIT_ACTION,
      outcome: 'denied',
      metadata: { reason },
      ipAddress,
    });
  }
}
