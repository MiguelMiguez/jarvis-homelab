import type {
  CurrentUser,
  LoginCredentials,
  ReauthenticateRequest,
  TotpDisableRequest,
  TotpEnableResponse,
  TotpSetupResponse,
  TotpStatus,
} from '../interfaces';
import { api, isApiError } from './api';

/** apps/api AuthController (`/api/v1/auth/*`). The session lives in an httpOnly cookie. */

export function login(credentials: LoginCredentials): Promise<CurrentUser> {
  // 401 here means wrong credentials or missing/bad TOTP, not an expired session.
  return api.post<CurrentUser>('/auth/login', credentials, { skipUnauthorizedHandler: true });
}

export function logout(): Promise<void> {
  return api.post<void>('/auth/logout', undefined, { skipUnauthorizedHandler: true });
}

/** Current user; rejects with ApiError 401 when there is no valid session. */
export function me(options: { signal?: AbortSignal } = {}): Promise<CurrentUser> {
  return api.get<CurrentUser>('/auth/me', { ...options, skipUnauthorizedHandler: true });
}

/** Step-up: enables L2 actions for 5 minutes. 401 = wrong password, totp_required, OR no session. */
export function reauthenticate(password: string, totpCode?: string): Promise<void> {
  const trimmedCode = totpCode?.trim();
  const body: ReauthenticateRequest = trimmedCode ? { password, totpCode: trimmedCode } : { password };
  return api.post<void>('/auth/reauthenticate', body, { skipUnauthorizedHandler: true });
}

export function getTotpStatus(options: { signal?: AbortSignal } = {}): Promise<TotpStatus> {
  return api.get<TotpStatus>('/auth/totp/status', options);
}

export function setupTotp(): Promise<TotpSetupResponse> {
  return api.post<TotpSetupResponse>('/auth/totp/setup');
}

export function enableTotp(code: string): Promise<TotpEnableResponse> {
  return api.post<TotpEnableResponse>('/auth/totp/enable', { code: code.trim() }, { skipUnauthorizedHandler: true });
}

export function disableTotp(password: string, code: string): Promise<void> {
  const body: TotpDisableRequest = { password, code: code.trim() };
  return api.post<void>('/auth/totp/disable', body, { skipUnauthorizedHandler: true });
}

export const INVALID_CREDENTIALS_MESSAGE = 'Invalid credentials';
export const SESSION_REQUIRED_MESSAGE = 'Authentication required';
export const TOTP_REQUIRED_CODE = 'totp_required';

export type ReauthFailure = 'wrong_password' | 'totp_required' | 'session_expired' | 'unknown_unauthorized' | 'other';

/** Synchronous classification from the error body. */
export function classifyReauthFailure(error: unknown): ReauthFailure {
  if (!isApiError(error) || error.status !== 401) return 'other';
  if (error.code === TOTP_REQUIRED_CODE) return 'totp_required';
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
