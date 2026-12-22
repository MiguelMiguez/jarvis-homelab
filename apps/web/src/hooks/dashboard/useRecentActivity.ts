import type { AuditEvent } from '../../interfaces';
import { listAuditEvents } from '../../services/audit.service';
import { usePolling, type PollingResult } from '../usePolling';

const ACTIVITY_INTERVAL_MS = 60_000;

/** Last `limit` audit events (admin only; idle when `enabled` is false). */
export function useRecentActivity(enabled: boolean, limit = 8): PollingResult<AuditEvent[]> {
  return usePolling(async (signal) => (await listAuditEvents({ limit }, { signal })).items, {
    intervalMs: ACTIVITY_INTERVAL_MS,
    enabled,
    errorFallback: 'No se pudo cargar la actividad reciente',
  });
}
