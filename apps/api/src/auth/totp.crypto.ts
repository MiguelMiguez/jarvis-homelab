import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_SECRET_BYTES = 20;
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_DEFAULT_WINDOW = 1;
const TOTP_CIPHER_VERSION = 'v1';
const HKDF_SALT = 'jarvis-totp-v1';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export interface TotpVerifyOptions {
  nowMs?: number;
  periodSeconds?: number;
  window?: number;
}

export interface RecoveryConsumeResult {
  matched: boolean;
  remainingHashes: string[];
}

export function base32Encode(data: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.replace(/[\s=-]+/g, '').toUpperCase();
  if (cleaned.length === 0) {
    throw new Error('Base32 input is empty');
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error('Invalid Base32 character');
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/** Generates a 160-bit random secret encoded as 32 RFC 4648 Base32 chars. */
export function generateTotpSecret(byteLength = TOTP_SECRET_BYTES): string {
  return base32Encode(randomBytes(byteLength));
}

/** Computes a 6-digit RFC 4226 / RFC 6238 HMAC-SHA1 OTP for the given counter step. */
export function computeHotp(secret: string, counter: bigint | number, digits = TOTP_DIGITS): string {
  const key = base32Decode(secret);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const digest = createHmac('sha1', key).update(counterBuf).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);

  const mod = 10 ** digits;
  return (binary % mod).toString().padStart(digits, '0');
}

export function generateTotp(secret: string, nowMs = Date.now(), periodSeconds = TOTP_PERIOD_SECONDS): string {
  const counter = Math.floor(nowMs / 1000 / periodSeconds);
  return computeHotp(secret, counter, TOTP_DIGITS);
}

/** Verifies a 6-digit RFC 6238 TOTP code across [-window, +window] in constant time. */
export function verifyTotp(secret: string, code: string, options: TotpVerifyOptions = {}): boolean {
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) {
    return false;
  }

  const nowMs = options.nowMs ?? Date.now();
  const periodSeconds = options.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const window = options.window ?? TOTP_DEFAULT_WINDOW;
  const currentCounter = Math.floor(nowMs / 1000 / periodSeconds);
  const candidate = Buffer.from(normalized, 'utf8');

  let matched = false;
  for (let delta = -window; delta <= window; delta++) {
    const step = currentCounter + delta;
    if (step < 0) continue;
    const expected = Buffer.from(computeHotp(secret, step, TOTP_DIGITS), 'utf8');
    if (timingSafeEqual(candidate, expected)) {
      matched = true;
    }
  }
  return matched;
}

export function buildOtpauthUri(username: string, secret: string, issuer = 'JARVIS'): string {
  const encodedIssuer = encodeURIComponent(issuer);
  const encodedLabel = `${encodedIssuer}:${encodeURIComponent(username)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${encodedLabel}?${params.toString()}`;
}

function deriveEncryptionKey(masterSecret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', masterSecret, HKDF_SALT, 'aes-256-gcm', 32));
}

function deriveRecoveryKey(masterSecret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', masterSecret, HKDF_SALT, 'recovery-hmac-sha256', 32));
}

/** Encrypts a Base32 TOTP secret as `v1:<ivHex>:<tagHex>:<ctHex>` using AES-256-GCM. */
export function encryptTotpSecret(secret: string, masterSecret: string): string {
  const key = deriveEncryptionKey(masterSecret);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${TOTP_CIPHER_VERSION}:${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`;
}

export function decryptTotpSecret(payload: string, masterSecret: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== TOTP_CIPHER_VERSION) {
    throw new Error('Invalid encrypted TOTP secret format');
  }
  const [, ivHex, tagHex, ctHex] = parts;
  if (!ivHex || !tagHex || !ctHex || !/^[0-9a-f]+$/i.test(ivHex) || !/^[0-9a-f]+$/i.test(tagHex) || !/^[0-9a-f]+$/i.test(ctHex)) {
    throw new Error('Invalid encrypted TOTP secret encoding');
  }

  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const ciphertext = Buffer.from(ctHex, 'hex');
  if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
    throw new Error('Invalid encrypted TOTP secret parameters');
  }

  const key = deriveEncryptionKey(masterSecret);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = randomBytes(4).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]+/g, '').toUpperCase();
}

export function hashRecoveryCode(code: string, masterSecret: string): string {
  const normalized = normalizeRecoveryCode(code);
  const key = deriveRecoveryKey(masterSecret);
  return createHmac('sha256', key).update(normalized).digest('hex');
}

export function consumeRecoveryCode(
  code: string,
  hashes: readonly string[],
  masterSecret: string,
): RecoveryConsumeResult {
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length === 0 || hashes.length === 0) {
    return { matched: false, remainingHashes: [...hashes] };
  }

  const candidate = Buffer.from(hashRecoveryCode(normalized, masterSecret), 'hex');
  let matchedIndex = -1;

  for (let i = 0; i < hashes.length; i++) {
    const storedHex = hashes[i];
    if (typeof storedHex !== 'string' || !/^[0-9a-f]{64}$/i.test(storedHex)) {
      continue;
    }
    const stored = Buffer.from(storedHex, 'hex');
    if (stored.length === candidate.length && timingSafeEqual(candidate, stored)) {
      matchedIndex = i;
    }
  }

  if (matchedIndex === -1) {
    return { matched: false, remainingHashes: [...hashes] };
  }

  return {
    matched: true,
    remainingHashes: hashes.filter((_, index) => index !== matchedIndex),
  };
}
