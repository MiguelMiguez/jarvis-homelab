import { generateSessionToken, hashSessionToken, isWellFormedSessionToken } from './session-token.js';

describe('session tokens', () => {
  it('generates distinct 256-bit base64url tokens that pass the format check', () => {
    const a = generateSessionToken();
    const b = generateSessionToken();

    expect(a).not.toBe(b);
    expect(Buffer.from(a, 'base64url')).toHaveLength(32);
    expect(isWellFormedSessionToken(a)).toBe(true);
  });

  it.each([undefined, 123, '', 'short', `${'a'.repeat(43)}=`, 'a'.repeat(42) + '!'])(
    'rejects malformed cookie value %s',
    (value) => {
      expect(isWellFormedSessionToken(value)).toBe(false);
    },
  );

  it('stores an HMAC that depends on the server secret, never the token itself', () => {
    const token = generateSessionToken();
    const hash = hashSessionToken(token, 'secret-a'.repeat(4));

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashSessionToken(token, 'secret-a'.repeat(4))).toBe(hash);
    expect(hashSessionToken(token, 'secret-b'.repeat(4))).not.toBe(hash);
  });
});
