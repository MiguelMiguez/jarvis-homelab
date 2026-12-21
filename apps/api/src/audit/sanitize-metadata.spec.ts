import { MAX_METADATA_BYTES, REDACTED, isSecretKey, sanitizeMetadata } from './sanitize-metadata.js';

describe('isSecretKey', () => {
  it.each([
    'password',
    'newPassword',
    'DB_PASSWORD',
    'accessToken',
    'refresh_token',
    'apiKey',
    'x-api-key',
    'Authorization',
    'cookie',
    'passwordHash',
    'tokenHash',
    'clientSecret',
    'totp',
  ])('treats %s as secret', (key) => {
    expect(isSecretKey(key)).toBe(true);
  });

  it.each(['promptTokens', 'completionTokens', 'username', 'toolId', 'container', 'sessionId'])(
    'keeps %s',
    (key) => {
      expect(isSecretKey(key)).toBe(false);
    },
  );
});

describe('sanitizeMetadata', () => {
  it('returns an empty object for undefined', () => {
    expect(sanitizeMetadata(undefined)).toEqual({});
  });

  it('redacts secrets at any depth, including inside arrays', () => {
    const result = sanitizeMetadata({
      username: 'miguel',
      password: 'hunter2',
      request: { headers: { authorization: 'Bearer abc', accept: 'json' } },
      providers: [{ id: 'openai', apiKey: 'sk-123' }],
    });

    expect(result).toEqual({
      username: 'miguel',
      password: REDACTED,
      request: { headers: { authorization: REDACTED, accept: 'json' } },
      providers: [{ id: 'openai', apiKey: REDACTED }],
    });
    expect(JSON.stringify(result)).not.toMatch(/hunter2|Bearer abc|sk-123/);
  });

  it('converts non-JSON values', () => {
    expect(
      sanitizeMetadata({
        at: new Date('2026-12-21T00:00:00.000Z'),
        big: 10n,
        nan: Number.NaN,
        fn: () => 1,
        missing: undefined,
        error: new TypeError('contains /srv/data path'),
      }),
    ).toEqual({
      at: '2026-12-21T00:00:00.000Z',
      big: '10',
      nan: 'NaN',
      fn: null,
      missing: null,
      error: { name: 'TypeError' },
    });
  });

  it('marks circular references but keeps repeated (non-circular) objects', () => {
    const shared = { id: 1 };
    const node: Record<string, unknown> = { a: shared, b: shared };
    node.self = node;

    expect(sanitizeMetadata(node)).toEqual({ a: { id: 1 }, b: { id: 1 }, self: '[Circular]' });
  });

  it('bounds depth and string length', () => {
    const deep = { l1: { l2: { l3: { l4: { l5: { l6: 'x' } } } } } };
    const result = sanitizeMetadata({ deep, long: 'a'.repeat(5_000) });

    expect(JSON.stringify(result)).toContain('[MaxDepth]');
    expect((result.long as string).length).toBeLessThanOrEqual(1_001);
  });

  it('replaces oversized metadata with a truncation marker', () => {
    const big = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, 'v'.repeat(900)]));

    const result = sanitizeMetadata(big);

    expect(result).toEqual({ truncated: true, originalBytes: expect.any(Number) });
    expect(result.originalBytes as number).toBeGreaterThan(MAX_METADATA_BYTES);
  });
});
