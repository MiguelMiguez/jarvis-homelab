export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue | readonly QueryValue[]>;

export interface RequestOptions {
  query?: QueryParams;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /**
   * Do not run the global 401 handler (clear auth + redirect). Used by login, the initial
   * /auth/me probe and reauthenticate, where 401 means "wrong password" or "not logged in yet".
   */
  skipUnauthorizedHandler?: boolean;
}

/**
 * Error bodies produced by jarvis-api:
 * - Nest default: { statusCode, message: string | string[], error }
 * - Custom (RecentAuthGuard, LlmExceptionFilter): { statusCode, code, message, retryable? }
 */
export interface ApiErrorBody {
  statusCode?: number;
  message?: string | string[];
  error?: string;
  code?: string;
  retryable?: boolean;
}

/** Stable client-side codes for errors without a server `code`. */
export type ClientErrorCode =
  | 'network_error'
  | 'invalid_response'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'validation_error'
  | 'rate_limited'
  | 'server_error'
  | 'http_error';

export const REAUTH_REQUIRED_CODE = 'reauthentication_required';

export type UnauthorizedHandler = () => void;
