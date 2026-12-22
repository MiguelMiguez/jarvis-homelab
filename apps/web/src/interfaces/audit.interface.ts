/** Mirrors apps/api/src/audit DTOs. */

import type { CursorPage } from './pagination.interface';

export type AuditActorType = 'user' | 'system';
export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** `<domain>.<action>[.<detail>]`, e.g. auth.login (same as the API validator). */
export const AUDIT_ACTION_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
export const AUDIT_PAGE_MAX = 200;

export interface AuditEvent {
  id: string;
  occurredAt: string;
  actorType: AuditActorType;
  actorUserId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  outcome: AuditOutcome;
  /** Sanitized server-side (secrets redacted, size bounded). */
  metadata: unknown;
  ipAddress: string | null;
  requestId: string | null;
}

export type AuditEventPage = CursorPage<AuditEvent>;

export interface ListAuditEventsQuery {
  /** Inclusive ISO 8601. */
  from?: string;
  /** Exclusive ISO 8601. */
  to?: string;
  action?: string;
  actorUserId?: string;
  outcome?: AuditOutcome;
  limit?: number;
  cursor?: string;
}
