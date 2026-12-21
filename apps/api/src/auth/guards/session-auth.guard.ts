import { Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../auth.decorators.js';
import { SESSION_COOKIE } from '../auth.constants.js';
import { SessionsService } from '../sessions.service.js';

/** Global: deny by default. Every route needs a valid session unless marked @Public(). */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const auth = await this.sessions.resolve(cookies?.[SESSION_COOKIE]);
    if (!auth) throw new UnauthorizedException('Authentication required');

    request.auth = auth;
    return true;
  }
}
