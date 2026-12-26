import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import {
  INVALID_CREDENTIALS_MESSAGE,
  SESSION_REQUIRED_MESSAGE,
  classifyReauthFailure,
  resolveReauthFailure,
} from './auth.service';

const unauthorized = (message: string) => new ApiError({ status: 401, code: 'unauthorized', message });

describe('classifyReauthFailure', () => {
  it('tells a wrong password from a missing session and totp_required (apps/api messages)', () => {
    expect(classifyReauthFailure(unauthorized(INVALID_CREDENTIALS_MESSAGE))).toBe('wrong_password');
    expect(classifyReauthFailure(unauthorized(SESSION_REQUIRED_MESSAGE))).toBe('session_expired');
    expect(
      classifyReauthFailure(new ApiError({ status: 401, code: 'totp_required', message: 'TOTP code required' })),
    ).toBe('totp_required');
    expect(classifyReauthFailure(unauthorized('Something else'))).toBe('unknown_unauthorized');
  });

  it('ignores non-401 errors', () => {
    expect(classifyReauthFailure(new ApiError({ status: 429, code: 'rate_limited', message: 'x' }))).toBe('other');
    expect(classifyReauthFailure(new Error('boom'))).toBe('other');
  });
});

describe('resolveReauthFailure', () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubMe = (status: number) => {
    const fetchMock = vi.fn(async () =>
      status === 200
        ? new Response(JSON.stringify({ id: '1', username: 'u', displayName: 'U', role: 'admin' }), {
            status,
            headers: { 'content-type': 'application/json' },
          })
        : new Response(JSON.stringify({ statusCode: status, message: 'x' }), { status }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('does not probe when the message is recognised', async () => {
    const fetchMock = stubMe(200);
    expect(await resolveReauthFailure(unauthorized(SESSION_REQUIRED_MESSAGE))).toBe('session_expired');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('probes /auth/me for an unrecognised 401: 401 there means the session is gone', async () => {
    stubMe(401);
    expect(await resolveReauthFailure(unauthorized('changed message'))).toBe('session_expired');
  });

  it('probes /auth/me for an unrecognised 401: success means a wrong password', async () => {
    stubMe(200);
    expect(await resolveReauthFailure(unauthorized('changed message'))).toBe('wrong_password');
  });
});
