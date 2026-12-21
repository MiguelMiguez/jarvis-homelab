import { ApprovalSigner, canonicalJson, type ConfirmationSubject } from './approval-signer.js';

const SECRET = 'session-secret-0123456789abcdef0123456789';

const subject: ConfirmationSubject = {
  approvalId: '0193f1b2-0000-7000-8000-000000000001',
  invocationId: '0193f1b2-0000-7000-8000-000000000002',
  toolId: 'homelab.request_action',
  arguments: { action: 'restart:homeassistant', options: { force: false } },
  expiresAt: new Date('2026-12-21T05:00:00.000Z'),
};

describe('canonicalJson', () => {
  it('is independent of key order at every level', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe(
      canonicalJson({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }),
    );
  });

  it('distinguishes different values and array order', () => {
    expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
    expect(canonicalJson({ a: '1' })).not.toBe(canonicalJson({ a: 1 }));
  });
});

describe('ApprovalSigner', () => {
  const signer = new ApprovalSigner(SECRET);
  const token = signer.sign(subject);

  it('produces a 256-bit base64url token that verifies for the same subject', () => {
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(signer.verify(subject, token)).toBe(true);
    expect(signer.verify({ ...subject, arguments: { options: { force: false }, action: 'restart:homeassistant' } }, token)).toBe(true);
  });

  it.each<[string, Partial<ConfirmationSubject>]>([
    ['another approval', { approvalId: '0193f1b2-0000-7000-8000-000000000009' }],
    ['another invocation', { invocationId: '0193f1b2-0000-7000-8000-000000000009' }],
    ['another tool', { toolId: 'homelab.other' }],
    ['changed arguments', { arguments: { action: 'restart:jellyfin', options: { force: false } } }],
    ['changed deadline', { expiresAt: new Date('2026-12-21T06:00:00.000Z') }],
  ])('rejects the token for %s', (_label, change) => {
    expect(signer.verify({ ...subject, ...change }, token)).toBe(false);
  });

  it('rejects tokens signed with another secret and malformed tokens', () => {
    expect(new ApprovalSigner(`${SECRET}x`).verify(subject, token)).toBe(false);
    expect(signer.verify(subject, '')).toBe(false);
    expect(signer.verify(subject, token.slice(0, -1))).toBe(false);
    expect(signer.verify(subject, `${token}A`)).toBe(false);
  });
});
