import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthContext } from '../auth.constants.js';
import { RECENT_AUTH_WINDOW_MS } from '../auth.constants.js';
import { CsrfGuard } from './csrf.guard.js';
import { RecentAuthGuard } from './recent-auth.guard.js';
import { RolesGuard } from './roles.guard.js';

function context(request: Partial<{ method: string; headers: Record<string, string>; auth: AuthContext }>): ExecutionContext {
  const headers = request.headers ?? {};
  const req = { method: 'GET', ...request, get: (name: string) => headers[name.toLowerCase()] };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

const auth = (role: 'admin' | 'member', reauthenticatedAt: Date | null = null): AuthContext => ({
  sessionId: 's',
  reauthenticatedAt,
  user: { id: 'u', username: 'miguel', displayName: 'Miguel', role },
});

describe('CsrfGuard', () => {
  const guard = new CsrfGuard();

  it.each(['GET', 'HEAD', 'OPTIONS'])('lets safe method %s through without the header', (method) => {
    expect(guard.canActivate(context({ method }))).toBe(true);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('rejects %s without the header', (method) => {
    expect(() => guard.canActivate(context({ method }))).toThrow(ForbiddenException);
  });

  it('rejects a wrong header value and accepts the expected one', () => {
    expect(() => guard.canActivate(context({ method: 'POST', headers: { 'x-jarvis-csrf': 'yes' } }))).toThrow(
      ForbiddenException,
    );
    expect(guard.canActivate(context({ method: 'POST', headers: { 'x-jarvis-csrf': '1' } }))).toBe(true);
  });
});

describe('RolesGuard', () => {
  const guardFor = (roles: string[] | undefined) => {
    const reflector = { getAllAndOverride: () => roles } as unknown as Reflector;
    return new RolesGuard(reflector);
  };

  it('allows any authenticated user when no role is required', () => {
    expect(guardFor(undefined).canActivate(context({ auth: auth('member') }))).toBe(true);
  });

  it('allows a matching role and rejects others', () => {
    expect(guardFor(['admin']).canActivate(context({ auth: auth('admin') }))).toBe(true);
    expect(() => guardFor(['admin']).canActivate(context({ auth: auth('member') }))).toThrow(ForbiddenException);
  });

  it('rejects when there is no auth context at all', () => {
    expect(() => guardFor(['admin']).canActivate(context({}))).toThrow(ForbiddenException);
  });
});

describe('RecentAuthGuard', () => {
  const guard = new RecentAuthGuard();
  const now = Date.parse('2026-12-21T12:00:00Z');

  it('accepts a re-authentication inside the window', () => {
    const at = new Date(now - RECENT_AUTH_WINDOW_MS);
    expect(guard.canActivate(context({ auth: auth('admin', at) }), now)).toBe(true);
  });

  it.each([
    ['never re-authenticated', null],
    ['re-authenticated too long ago', new Date(now - RECENT_AUTH_WINDOW_MS - 1)],
  ])('rejects when %s', (_label, at) => {
    expect(() => guard.canActivate(context({ auth: auth('admin', at) }), now)).toThrow(ForbiddenException);
  });
});
