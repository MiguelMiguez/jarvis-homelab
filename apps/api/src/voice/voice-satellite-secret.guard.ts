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

export const VOICE_SATELLITE_REQUESTS_PER_MINUTE = 20;
export const VOICE_SATELLITE_SECRET_HEADER = 'x-voice-satellite-secret';
export const VOICE_SATELLITE_AUDIT_ACTION = 'voice.satellite';

export type VoiceSatelliteDenyReason = 'rate_limited' | 'not_configured' | 'missing_secret' | 'invalid_secret';

function secretsMatch(expected: string, provided: string): boolean {
  const a = createHash('sha256').update(expected, 'utf8').digest();
  const b = createHash('sha256').update(provided, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/**
 * Authenticates POST /api/v1/voice/satellite/turn (host-only loopback caller, ADR-0027):
 * per-IP rate limit (429), fail-closed when unset (503), and constant-time secret check (401).
 */
@Injectable()
export class VoiceSatelliteSecretGuard implements CanActivate {
  private readonly limiter = new FixedWindowLimiter(VOICE_SATELLITE_REQUESTS_PER_MINUTE, 60_000);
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
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, code: 'rate_limited', message: 'Too many voice satellite requests' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const satellite = this.config.voice.satellite;
    if (!satellite) {
      await this.recordDenied('not_configured', req.ip);
      throw new ServiceUnavailableException('Voice satellite is not configured');
    }

    const provided = req.headers[VOICE_SATELLITE_SECRET_HEADER];
    if (typeof provided !== 'string' || provided.length === 0) {
      await this.recordDenied('missing_secret', req.ip);
      throw new UnauthorizedException('Invalid voice satellite secret');
    }
    if (!secretsMatch(satellite.secret, provided)) {
      await this.recordDenied('invalid_secret', req.ip);
      throw new UnauthorizedException('Invalid voice satellite secret');
    }
    return true;
  }

  private async recordDenied(reason: VoiceSatelliteDenyReason, ipAddress: string | undefined): Promise<void> {
    await this.audit
      .record({
        actor: { type: 'system' },
        action: VOICE_SATELLITE_AUDIT_ACTION,
        outcome: 'denied',
        metadata: { reason },
        ipAddress,
      })
      .catch(() => undefined);
  }
}
