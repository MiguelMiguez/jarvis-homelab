import { HttpException, HttpStatus, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { FixedWindowLimiter } from '../common/fixed-window-limiter.js';

/** Per user and per endpoint (transcribe and synthesize have separate budgets). */
export const VOICE_REQUESTS_PER_MINUTE = 10;

/**
 * Per-user fixed-window limit for the voice endpoints: each call ties up the local Whisper/Piper
 * containers (CPU/GPU) and transcribe accepts multi-megabyte bodies. Runs after the global
 * session guard, so `req.auth` is always set. Answers 429 with the same `code` shape as
 * ToolError/LlmError (`rate_limited`).
 */
@Injectable()
export class VoiceRateLimitGuard implements CanActivate {
  private readonly limiter = new FixedWindowLimiter(VOICE_REQUESTS_PER_MINUTE, 60_000);

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const userId = req.auth?.user.id;
    if (!userId) return false;
    if (!this.limiter.tryConsume(`${userId}:${context.getHandler().name}`)) {
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, code: 'rate_limited', message: 'Too many voice requests, slow down' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
