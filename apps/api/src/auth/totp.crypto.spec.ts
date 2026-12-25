import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  computeHotp,
  consumeRecoveryCode,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotp,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotp,
} from './totp.crypto.js';

const MASTER_SECRET = 'test-session-secret-with-plenty-of-entropy-0123456789';
// RFC 6238 Appendix B SHA-1 test seed: "12345678901234567890"
const RFC6238_SEED_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('totp.crypto', () => {
  describe('Base32 (RFC 4648)', () => {
    it('encodes and decodes round-trip including known RFC 4648 vector', () => {
      expect(base32Encode(Buffer.from('12345678901234567890', 'ascii'))).toBe(RFC6238_SEED_BASE32);
      expect(base32Decode(RFC6238_SEED_BASE32).toString('ascii')).toBe('12345678901234567890');
    });

    it('generates a 32-char Base32 secret from 20 random bytes', () => {
      const secret = generateTotpSecret();
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(base32Decode(secret)).toHaveLength(20);
    });

    it('ignores whitespace, hyphens, padding and lowercase when decoding', () => {
      expect(base32Decode(' gezd-gnbv gy3t qojq==== ').toString('ascii')).toBe('1234567890');
    });

    it('rejects empty and invalid Base32 input', () => {
      expect(() => base32Decode('')).toThrow();
      expect(() => base32Decode('INVALID!0189')).toThrow();
    });
  });

  describe('TOTP (RFC 6238 SHA-1)', () => {
    it.each([
      [59, '287082'],
      [1_111_111_109, '081804'],
      [1_111_111_111, '050471'],
      [1_234_567_890, '005924'],
      [2_000_000_000, '279037'],
      [20_000_000_000, '353130'],
    ])('matches RFC 6238 Appendix B vector at T=%i', (unixSeconds, expected) => {
      expect(generateTotp(RFC6238_SEED_BASE32, unixSeconds * 1000)).toBe(expected);
      expect(verifyTotp(RFC6238_SEED_BASE32, expected, { nowMs: unixSeconds * 1000, window: 0 })).toBe(true);
    });

    it('accepts codes within ±1 step window and rejects ±2 steps', () => {
      const baseMs = 1_700_000_010_000;
      const step = Math.floor(baseMs / 30_000);
      const prev = computeHotp(RFC6238_SEED_BASE32, step - 1);
      const curr = computeHotp(RFC6238_SEED_BASE32, step);
      const next = computeHotp(RFC6238_SEED_BASE32, step + 1);
      const tooOld = computeHotp(RFC6238_SEED_BASE32, step - 2);
      const tooNew = computeHotp(RFC6238_SEED_BASE32, step + 2);

      expect(verifyTotp(RFC6238_SEED_BASE32, prev, { nowMs: baseMs })).toBe(true);
      expect(verifyTotp(RFC6238_SEED_BASE32, curr, { nowMs: baseMs })).toBe(true);
      expect(verifyTotp(RFC6238_SEED_BASE32, next, { nowMs: baseMs })).toBe(true);
      expect(verifyTotp(RFC6238_SEED_BASE32, tooOld, { nowMs: baseMs })).toBe(false);
      expect(verifyTotp(RFC6238_SEED_BASE32, tooNew, { nowMs: baseMs })).toBe(false);
    });

    it('rejects malformed codes', () => {
      expect(verifyTotp(RFC6238_SEED_BASE32, '12345')).toBe(false);
      expect(verifyTotp(RFC6238_SEED_BASE32, 'abcdef')).toBe(false);
      expect(verifyTotp(RFC6238_SEED_BASE32, '')).toBe(false);
    });
  });

  describe('buildOtpauthUri', () => {
    it('builds a valid otpauth URI with default issuer JARVIS', () => {
      const uri = buildOtpauthUri('miguel', RFC6238_SEED_BASE32);
      expect(uri).toBe(
        `otpauth://totp/JARVIS:miguel?secret=${RFC6238_SEED_BASE32}&issuer=JARVIS&algorithm=SHA1&digits=6&period=30`,
      );
    });

    it('encodes special characters in issuer and username', () => {
      const uri = buildOtpauthUri('user name@home', 'ABCD', 'My Lab');
      expect(uri).toContain('otpauth://totp/My%20Lab:user%20name%40home?');
      expect(uri).toContain('issuer=My+Lab');
    });
  });

  describe('AES-256-GCM secret encryption', () => {
    it('encrypts with v1 prefix, unique IVs, and decrypts back identically', () => {
      const secret = generateTotpSecret();
      const enc1 = encryptTotpSecret(secret, MASTER_SECRET);
      const enc2 = encryptTotpSecret(secret, MASTER_SECRET);

      expect(enc1).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
      expect(enc1).not.toBe(enc2);
      expect(enc1).not.toContain(secret);
      expect(decryptTotpSecret(enc1, MASTER_SECRET)).toBe(secret);
      expect(decryptTotpSecret(enc2, MASTER_SECRET)).toBe(secret);
    });

    it('detects tampering with ciphertext, auth tag, IV, format, or wrong key', () => {
      const secret = generateTotpSecret();
      const enc = encryptTotpSecret(secret, MASTER_SECRET);
      const [ver, iv, tag, ct] = enc.split(':') as [string, string, string, string];
      const flip = (hex: string) => (hex[0] === 'a' ? 'b' : 'a') + hex.slice(1);

      expect(() => decryptTotpSecret(`${ver}:${flip(iv)}:${tag}:${ct}`, MASTER_SECRET)).toThrow();
      expect(() => decryptTotpSecret(`${ver}:${iv}:${flip(tag)}:${ct}`, MASTER_SECRET)).toThrow();
      expect(() => decryptTotpSecret(`${ver}:${iv}:${tag}:${flip(ct)}`, MASTER_SECRET)).toThrow();
      expect(() => decryptTotpSecret(`v2:${iv}:${tag}:${ct}`, MASTER_SECRET)).toThrow();
      expect(() => decryptTotpSecret('not-valid', MASTER_SECRET)).toThrow();
      expect(() => decryptTotpSecret(enc, 'different-master-secret-value-000000')).toThrow();
    });
  });

  describe('recovery codes', () => {
    it('generates 8 unique XXXX-XXXX uppercase hex codes by default', () => {
      const codes = generateRecoveryCodes();
      expect(codes).toHaveLength(8);
      for (const code of codes) {
        expect(code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
      }
      expect(new Set(codes).size).toBe(8);
    });

    it('normalizes hyphens, spaces and case when hashing and consuming', () => {
      const codes = generateRecoveryCodes(3);
      const hashes = codes.map((c) => hashRecoveryCode(c, MASTER_SECRET));
      const target = codes[1]!;

      const first = consumeRecoveryCode(` ${target.toLowerCase().replace('-', '  ')} `, hashes, MASTER_SECRET);
      expect(first.matched).toBe(true);
      expect(first.remainingHashes).toHaveLength(2);

      // Single-use: consuming the same code again fails against remainingHashes
      const second = consumeRecoveryCode(target, first.remainingHashes, MASTER_SECRET);
      expect(second.matched).toBe(false);
      expect(second.remainingHashes).toHaveLength(2);
    });

    it('rejects empty codes, unknown codes, and wrong master secret', () => {
      const [code] = generateRecoveryCodes(1);
      const hashes = [hashRecoveryCode(code!, MASTER_SECRET)];

      expect(consumeRecoveryCode('', hashes, MASTER_SECRET).matched).toBe(false);
      expect(consumeRecoveryCode('0000-0000', hashes, MASTER_SECRET).matched).toBe(false);
      expect(consumeRecoveryCode(code!, hashes, 'wrong-secret').matched).toBe(false);
    });
  });
});
