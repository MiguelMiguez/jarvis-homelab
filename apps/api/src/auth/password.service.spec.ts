import { PasswordService } from './password.service.js';

describe('PasswordService', () => {
  const passwords = new PasswordService();

  it('hashes with argon2id and the OWASP minimum parameters', async () => {
    const hash = await passwords.hash('correct horse battery staple');

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await passwords.hash('correct horse battery staple');

    await expect(passwords.verify(hash, 'correct horse battery staple')).resolves.toBe(true);
    await expect(passwords.verify(hash, 'Correct horse battery staple')).resolves.toBe(false);
  });

  it('returns false (does not throw) for a malformed stored hash', async () => {
    await expect(passwords.verify('not-a-phc-string', 'whatever')).resolves.toBe(false);
  });

  it('always fails the dummy verification used for unknown users', async () => {
    await expect(passwords.verifyAgainstDummy('jarvis-dummy-password-for-timing')).resolves.toBe(false);
  });
});
