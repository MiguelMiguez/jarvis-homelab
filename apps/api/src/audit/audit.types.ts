import type { AuditOutcome } from '../generated/prisma/client.js';

/** Dotted lowercase identifier: `<domain>.<action>[.<detail>]`, e.g. `auth.login`, `tool.invoke`. */
export const AUDIT_ACTION_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
export const AUDIT_ACTION_MAX_LENGTH = 128;

export type AuditActor = { type: 'user'; userId: string } | { type: 'system' };

export interface AuditEntry {
  actor: AuditActor;
  action: string;
  outcome: AuditOutcome;
  target?: { type: string; id: string };
  /** Sanitized before persisting (secrets redacted, size bounded). */
  metadata?: Record<string, unknown>;
  ipAddress?: string;
}
