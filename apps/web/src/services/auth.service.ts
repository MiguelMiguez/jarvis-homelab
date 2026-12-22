import type { CurrentUser, LoginCredentials, ReauthenticateRequest } from '../interfaces';
import { api, isApiError } from './api';

/** apps/api AuthController (`/api/v1/auth/*`). The session lives in an httpOnly cookie. */

export function login(credentials: LoginCredentials): Promise<CurrentUser> {
  // 401 here means wrong credentials, not an expired session.
  return api.post<CurrentUser>('/auth/login', credentials, { skipUnauthorizedHandler: true });
}

export function logout(): Promise<void> {
  return api.post<void>('/auth/logout', undefined, { skipUnauthorizedHandler: true });
}

/** Current user; rejects with ApiError 401 when there is no valid session. */
export function me(options: { signal?: AbortSignal } = {}): Promise<CurrentUser> {
  return api.get<CurrentUser>('/auth/me', { ...options, skipUnauthorizedHandler: true });
}

/** Step-up: enables L2 actions for 5 minutes. 401 = wrong password OR no session (see below). */
export function reauthenticate(password: string): Promise<void> {
  const body: ReauthenticateRequest = { password };
  return api.post<void>('/auth/reauthenticate', body, { skipUnauthorizedHandler: true });
}

/**
 * Both failures of POST /auth/reauthenticate are 401 without a `code` (apps/api):
 * - AuthService: `UnauthorizedException('Invalid credentials')` -> wrong password.
 * - SessionAuthGuard: `UnauthorizedException('Authentication required')` -> session gone.
 */
export const INVALID_CREDENTIALS_MESSAGE = 'Invalid credentials';
export const SESSION_REQUIRED_MESSAGE = 'Authentication required';

export type ReauthFailure = 'wrong_password' | 'session_expired' | 'unknown_unauthorized' | 'other';

/** Synchronous classification from the error body. */
export function classifyReauthFailure(error: unknown): ReauthFailure {
  if (!isApiError(error) || error.status !== 401) return 'other';
  if (error.message === SESSION_REQUIRED_MESSAGE) return 'session_expired';
  if (error.message === INVALID_CREDENTIALS_MESSAGE) return 'wrong_password';
  return 'unknown_unauthorized';
}

/**
 * Like classifyReauthFailure, but resolves an unrecognised 401 (message changed server-side) by
 * probing GET /auth/me: 401 there means the session is gone, success means a wrong password.
 */
export async function resolveReauthFailure(error: unknown): Promise<Exclude<ReauthFailure, 'unknown_unauthorized'>> {
  const kind = classifyReauthFailure(error);
  if (kind !== 'unknown_unauthorized') return kind;
  try {
    await me();
    return 'wrong_password';
  } catch (probeError) {
    return isApiError(probeError) && probeError.status === 401 ? 'session_expired' : 'other';
  }
}
