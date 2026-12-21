import { createHmac, randomBytes } from 'node:crypto';

const TOKEN_BYTES = 32;

/** Opaque 256-bit session token, sent only in the httpOnly cookie. */
export function generateSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/**
 * What is stored in sessions.token_hash: HMAC-SHA256(SESSION_SECRET, token), hex.
 * A database leak alone does not allow forging or replaying sessions.
 */
export function hashSessionToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

/** Rejects obviously malformed cookies before touching the database. */
export function isWellFormedSessionToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}
