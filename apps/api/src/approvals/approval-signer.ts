import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Stable JSON: object keys sorted at every level, so equal arguments always hash the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export interface ConfirmationSubject {
  approvalId: string;
  invocationId: string;
  toolId: string;
  arguments: unknown;
  expiresAt: Date;
}

/**
 * Server-signed confirmation for an L2 approval (security-model.md): binds the decision to the
 * exact tool, arguments and deadline the approver was shown. It is only obtainable by reading the
 * approval with an admin session, so a "yes" typed in the chat, a model or a cross-site request
 * cannot approve anything.
 */
export class ApprovalSigner {
  private readonly key: Buffer;

  constructor(sessionSecret: string) {
    // Domain-separated key: a session token hash can never be reused as a confirmation.
    this.key = createHmac('sha256', sessionSecret).update('jarvis:approval-confirmation:v1').digest();
  }

  sign(subject: ConfirmationSubject): string {
    const argsHash = createHash('sha256').update(canonicalJson(subject.arguments)).digest('hex');
    const payload = [
      'v1',
      subject.approvalId,
      subject.invocationId,
      subject.toolId,
      argsHash,
      subject.expiresAt.toISOString(),
    ].join('|');
    return createHmac('sha256', this.key).update(payload).digest('base64url');
  }

  verify(subject: ConfirmationSubject, token: string): boolean {
    const expected = Buffer.from(this.sign(subject), 'utf8');
    const given = Buffer.from(token, 'utf8');
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}
