import { env } from '../config/env';
import {
  REAUTH_REQUIRED_CODE,
  type ApiErrorBody,
  type ClientErrorCode,
  type HttpMethod,
  type QueryParams,
  type RequestOptions,
  type UnauthorizedHandler,
} from '../interfaces';

/**
 * CSRF contract of jarvis-api (apps/api/src/auth/auth.constants.ts + guards/csrf.guard.ts):
 * every non-safe method must carry `x-jarvis-csrf: 1`. It is a custom-header defense (no token,
 * no cookie): browsers cannot send it cross-site without a CORS preflight the API never grants.
 */
export const CSRF_HEADER = 'x-jarvis-csrf';
export const CSRF_HEADER_VALUE = '1';
export const REQUEST_ID_HEADER = 'x-request-id';

const SAFE_METHODS: ReadonlySet<HttpMethod> = new Set<HttpMethod>(['GET', 'HEAD']);

const STATUS_CODES: Record<number, ClientErrorCode> = {
  400: 'validation_error',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  429: 'rate_limited',
};

const DEFAULT_MESSAGES: Partial<Record<ClientErrorCode, string>> = {
  network_error: 'No se pudo conectar con el servidor',
  invalid_response: 'Respuesta inválida del servidor',
  unauthorized: 'Tu sesión expiró. Iniciá sesión nuevamente',
  forbidden: 'No tenés permisos para esta acción',
  not_found: 'Recurso no encontrado',
  rate_limited: 'Demasiadas solicitudes. Esperá un momento',
  server_error: 'Error interno del servidor',
};

/** Typed error for every failed API call (HTTP error, network failure or malformed response). */
export class ApiError extends Error {
  override readonly name: string = 'ApiError';
  /** HTTP status; 0 for network failures. */
  readonly status: number;
  /** Server `code` when present (e.g. reauthentication_required, budget_exceeded), else a ClientErrorCode. */
  readonly code: string;
  /** Validation messages when the server answered `message: string[]`. */
  readonly details: readonly string[];
  readonly retryable: boolean;
  readonly requestId: string | undefined;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    details?: readonly string[];
    retryable?: boolean;
    requestId?: string;
  }) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.details = init.details ?? [];
    this.retryable = init.retryable ?? false;
    this.requestId = init.requestId;
  }
}

/**
 * 403 `reauthentication_required` from RecentAuthGuard (step-up, ≤ 5 min). The UI catches it to
 * open the re-authentication dialog and retry (see auth/useReauthFlow).
 */
export class ReauthRequiredError extends ApiError {
  override readonly name: string = 'ReauthRequiredError';
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isReauthRequired(error: unknown): error is ReauthRequiredError {
  return error instanceof ReauthRequiredError;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

// ---------------------------------------------------------------------------
// 401 handling: AuthProvider registers a handler that clears the session state;
// ProtectedRoute then redirects to /login.
// ---------------------------------------------------------------------------

let unauthorizedHandler: UnauthorizedHandler | null = null;

/** Registers the global 401 handler. Returns an unregister function. */
export function setUnauthorizedHandler(handler: UnauthorizedHandler): () => void {
  unauthorizedHandler = handler;
  return () => {
    if (unauthorizedHandler === handler) unauthorizedHandler = null;
  };
}

/** Runs the global 401 handler explicitly (session found to be gone on a call that skipped it). */
export function notifyUnauthorized(): void {
  unauthorizedHandler?.();
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

export function buildUrl(path: string, query?: QueryParams, baseUrl: string = env.apiBaseUrl): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const params = new URLSearchParams();
  if (query) {
    for (const [key, raw] of Object.entries(query)) {
      const values = Array.isArray(raw) ? raw : [raw];
      for (const value of values) {
        if (value !== undefined && value !== null) params.append(key, String(value));
      }
    }
  }
  const search = params.toString();
  return `${baseUrl}${normalizedPath}${search ? `?${search}` : ''}`;
}

export function buildHeaders(
  method: HttpMethod,
  options: { hasBody: boolean; accept?: string; extra?: Record<string, string> },
): Headers {
  const headers = new Headers(options.extra);
  headers.set('Accept', options.accept ?? 'application/json');
  if (options.hasBody) headers.set('Content-Type', 'application/json');
  if (!SAFE_METHODS.has(method)) headers.set(CSRF_HEADER, CSRF_HEADER_VALUE);
  return headers;
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  return typeof value === 'object' && value !== null;
}

function fallbackCode(status: number): ClientErrorCode {
  return STATUS_CODES[status] ?? (status >= 500 ? 'server_error' : 'http_error');
}

/** Normalizes any jarvis-api error body into an ApiError (or ReauthRequiredError). */
export function apiErrorFromBody(status: number, body: unknown, requestId?: string): ApiError {
  const parsed = isErrorBody(body) ? body : {};
  const code = typeof parsed.code === 'string' && parsed.code ? parsed.code : fallbackCode(status);
  const details = Array.isArray(parsed.message) ? parsed.message.filter((m) => typeof m === 'string') : [];
  const serverMessage =
    typeof parsed.message === 'string' ? parsed.message : details.length > 0 ? details.join('. ') : undefined;
  const message =
    serverMessage ?? DEFAULT_MESSAGES[code as ClientErrorCode] ?? `Error ${status}`;
  const init = {
    status,
    code,
    message,
    details,
    retryable: parsed.retryable === true,
    requestId,
  };
  return status === 403 && code === REAUTH_REQUIRED_CODE ? new ReauthRequiredError(init) : new ApiError(init);
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

/**
 * Performs the HTTP call with session cookie + CSRF header and turns non-2xx answers into
 * ApiError. Shared by the JSON client and the SSE helper. Abort errors are rethrown untouched.
 */
export async function sendRequest(
  method: HttpMethod,
  path: string,
  options: RequestOptions = {},
  accept?: string,
): Promise<Response> {
  const hasBody = options.body !== undefined;
  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      headers: buildHeaders(method, { hasBody, accept, extra: options.headers }),
      body: hasBody ? JSON.stringify(options.body) : undefined,
      credentials: 'include',
      signal: options.signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError({ status: 0, code: 'network_error', message: DEFAULT_MESSAGES.network_error ?? '' });
  }

  if (response.ok) return response;

  const requestId = response.headers.get(REQUEST_ID_HEADER) ?? undefined;
  const error = apiErrorFromBody(response.status, await readBody(response), requestId);
  if (response.status === 401 && !options.skipUnauthorizedHandler) unauthorizedHandler?.();
  throw error;
}

async function request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<T> {
  const response = await sendRequest(method, path, options);
  if (response.status === 204 || method === 'HEAD') return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError({
      status: response.status,
      code: 'invalid_response',
      message: DEFAULT_MESSAGES.invalid_response ?? '',
      requestId: response.headers.get(REQUEST_ID_HEADER) ?? undefined,
    });
  }
}

type BodylessOptions = Omit<RequestOptions, 'body'>;

/** Typed JSON client for jarvis-api. Paths are relative to VITE_API_BASE_URL (default /api/v1). */
export const api = {
  get: <T>(path: string, options?: BodylessOptions) => request<T>('GET', path, options),
  post: <T>(path: string, body?: unknown, options?: BodylessOptions) =>
    request<T>('POST', path, { ...options, body }),
  put: <T>(path: string, body?: unknown, options?: BodylessOptions) =>
    request<T>('PUT', path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options?: BodylessOptions) =>
    request<T>('PATCH', path, { ...options, body }),
  delete: <T>(path: string, options?: BodylessOptions) => request<T>('DELETE', path, options),
};
