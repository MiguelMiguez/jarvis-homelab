import type { AuditEventPage, ListAuditEventsQuery } from '../interfaces';
import { api } from './api';

/** apps/api AuditController (`/audit`, admin only). Newest first, cursor-paginated. */
export function listAuditEvents(query: ListAuditEventsQuery = {}, options: { signal?: AbortSignal } = {}): Promise<AuditEventPage> {
  return api.get<AuditEventPage>('/audit', {
    ...options,
    query: {
      from: query.from,
      to: query.to,
      action: query.action,
      actorUserId: query.actorUserId,
      outcome: query.outcome,
      limit: query.limit,
      cursor: query.cursor,
    },
  });
}
