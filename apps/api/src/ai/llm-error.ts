export type LlmErrorCode =
  | 'provider_not_available'
  | 'sensitive_data_blocked'
  | 'rate_limited'
  | 'budget_exceeded'
  | 'busy'
  | 'unavailable'
  | 'timeout'
  | 'model_not_found'
  | 'bad_request'
  | 'auth'
  | 'provider_error'
  | 'cancelled';

/**
 * Normalized provider error. `message` is safe to show to the user: adapters never put API keys,
 * URLs with credentials or raw upstream bodies longer than a short excerpt in it.
 */
export class LlmError extends Error {
  constructor(
    readonly code: LlmErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

export function toLlmError(error: unknown): LlmError {
  if (error instanceof LlmError) return error;
  if (error instanceof Error && error.name === 'AbortError') {
    return new LlmError('cancelled', 'Request cancelled');
  }
  return new LlmError('provider_error', 'Unexpected provider error', true);
}

/** Short, single-line excerpt of an upstream error body for logs/messages. */
export function excerpt(text: string, max = 200): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
