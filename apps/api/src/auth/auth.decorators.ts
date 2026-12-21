import {
  SetMetadata,
  UseGuards,
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
} from '@nestjs/common';
import { ApiForbiddenResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import type { UserRole } from '../generated/prisma/client.js';
import type { AuthContext } from './auth.constants.js';
import { RecentAuthGuard } from './guards/recent-auth.guard.js';

export const IS_PUBLIC_KEY = 'jarvis:isPublic';
export const ROLES_KEY = 'jarvis:roles';

/** Opt-out of the global session guard. Use only for health checks and login. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Restricts a route to the given roles (checked by the global RolesGuard). */
export const Roles = (...roles: UserRole[]) =>
  applyDecorators(SetMetadata(ROLES_KEY, roles), ApiForbiddenResponse({ description: 'Role not allowed' }));

/** Requires a password re-entry in the last 5 minutes (L2 actions, ADR-0013). */
export const RequireRecentAuth = () =>
  applyDecorators(
    UseGuards(RecentAuthGuard),
    ApiForbiddenResponse({ description: 'Recent re-authentication required' }),
  );

/** Authenticated context set by SessionAuthGuard. Only valid on non-public routes. */
export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const auth = ctx.switchToHttp().getRequest<Request>().auth;
  if (!auth) throw new Error('CurrentAuth used on a route without authentication');
  return auth;
});

export const ApiAuth = () =>
  applyDecorators(ApiUnauthorizedResponse({ description: 'Missing, invalid or expired session' }));
