import { describe, expect, it } from 'vitest';
import {
  ApiError,
  CSRF_HEADER,
  ReauthRequiredError,
  apiErrorFromBody,
  buildHeaders,
  buildUrl,
} from './api';

describe('buildHeaders', () => {
  it('adds the CSRF header to state-changing methods only', () => {
    expect(buildHeaders('POST', { hasBody: true }).get(CSRF_HEADER)).toBe('1');
    expect(buildHeaders('PATCH', { hasBody: true }).get(CSRF_HEADER)).toBe('1');
    expect(buildHeaders('DELETE', { hasBody: false }).get(CSRF_HEADER)).toBe('1');
    expect(buildHeaders('GET', { hasBody: false }).get(CSRF_HEADER)).toBeNull();
  });

  it('sets Content-Type only when there is a body', () => {
    expect(buildHeaders('POST', { hasBody: false }).get('Content-Type')).toBeNull();
    expect(buildHeaders('POST', { hasBody: true }).get('Content-Type')).toBe('application/json');
  });
});

describe('buildUrl', () => {
  it('joins base, path and query, skipping empty values', () => {
    expect(buildUrl('/conversations', { limit: 20, cursor: undefined, archived: false }, '/api/v1')).toBe(
      '/api/v1/conversations?limit=20&archived=false',
    );
  });
});

describe('apiErrorFromBody', () => {
  it('maps the step-up 403 to ReauthRequiredError', () => {
    const error = apiErrorFromBody(403, {
      statusCode: 403,
      error: 'Forbidden',
      code: 'reauthentication_required',
      message: 'Re-enter your password to continue',
    });
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect(error.code).toBe('reauthentication_required');
  });

  it('keeps other 403s as plain ApiError', () => {
    const error = apiErrorFromBody(403, { statusCode: 403, message: 'Insufficient role', error: 'Forbidden' });
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(ReauthRequiredError);
    expect(error.code).toBe('forbidden');
  });

  it('joins validation messages and exposes them as details', () => {
    const error = apiErrorFromBody(400, { statusCode: 400, message: ['a is required', 'b too long'] });
    expect(error.code).toBe('validation_error');
    expect(error.details).toEqual(['a is required', 'b too long']);
    expect(error.message).toBe('a is required. b too long');
  });

  it('preserves LLM error codes and retryable flag', () => {
    const error = apiErrorFromBody(503, { statusCode: 503, code: 'busy', message: 'Busy', retryable: true });
    expect(error.code).toBe('busy');
    expect(error.retryable).toBe(true);
  });

  it('falls back to a generic message without body', () => {
    expect(apiErrorFromBody(500, undefined).code).toBe('server_error');
  });
});
