import type { UserRole } from '../generated/prisma/client.js';

export const SESSION_COOKIE = 'jarvis_session';
export const SESSION_COOKIE_PATH = '/api';

/**
 * Custom header required on every state-changing request. Browsers cannot send it cross-site
 * without a CORS preflight, which this API never grants: together with SameSite=Strict it
 * blocks CSRF (OWASP "custom request header" defense).
 */
export const CSRF_HEADER = 'x-jarvis-csrf';
export const CSRF_HEADER_VALUE = '1';

/** Step-up window for L2 actions (ADR-0013). */
export const RECENT_AUTH_WINDOW_MS = 5 * 60_000;

/** Persistent account lock (stored in users.locked_until). */
export const MAX_FAILED_LOGINS = 5;
export const ACCOUNT_LOCK_MS = 15 * 60_000;

/** In-memory limits on failed attempts (cover unknown usernames and many accounts per IP). */
export const LOGIN_FAILURES_PER_IP = 20;
export const LOGIN_FAILURES_PER_USERNAME = 10;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60_000;

/** lastSeenAt is written at most this often to avoid a DB write per request. */
export const SESSION_TOUCH_INTERVAL_MS = 60_000;

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,63}$/;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

export interface AuthenticatedUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  totpEnabled?: boolean;
}

export interface AuthContext {
  user: AuthenticatedUser;
  sessionId: string;
  reauthenticatedAt: Date | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by SessionAuthGuard on authenticated routes. */
      auth?: AuthContext;
    }
  }
}
