import { ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { UserRole } from '../../generated/prisma/client.js';
import { ROLES_KEY } from '../auth.decorators.js';

/** Global: enforces @Roles(...). Runs after SessionAuthGuard. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;

    const role = context.switchToHttp().getRequest<Request>().auth?.user.role;
    if (role && roles.includes(role)) return true;
    throw new ForbiddenException('Insufficient role');
  }
}
