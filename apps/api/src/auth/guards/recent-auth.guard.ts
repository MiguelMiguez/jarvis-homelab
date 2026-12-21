import { ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { RECENT_AUTH_WINDOW_MS } from '../auth.constants.js';

/** Step-up check for L2 actions: the session re-entered its password recently (ADR-0013). */
@Injectable()
export class RecentAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext, now = Date.now()): boolean {
    const at = context.switchToHttp().getRequest<Request>().auth?.reauthenticatedAt;
    if (at && now - at.getTime() <= RECENT_AUTH_WINDOW_MS) return true;
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      code: 'reauthentication_required',
      message: 'Re-enter your password to continue',
    });
  }
}
