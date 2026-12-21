import { ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '../auth.constants.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Global: every state-changing request must carry the custom CSRF header (see CSRF_HEADER). */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method)) return true;
    if (request.get(CSRF_HEADER) === CSRF_HEADER_VALUE) return true;
    throw new ForbiddenException(`Missing ${CSRF_HEADER} header`);
  }
}
