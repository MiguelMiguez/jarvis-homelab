import type { SystemStatus } from '../../interfaces';
import { getSystemStatus } from '../../services/system.service';
import { usePolling, type PollingResult } from '../usePolling';

/** GET /system/status, polled every `intervalMs` (paused while the tab is hidden). */
export function useSystemStatus(intervalMs: number): PollingResult<SystemStatus> {
  return usePolling((signal) => getSystemStatus({ signal }), {
    intervalMs,
    errorFallback: 'No se pudo obtener el estado del servidor',
  });
}
