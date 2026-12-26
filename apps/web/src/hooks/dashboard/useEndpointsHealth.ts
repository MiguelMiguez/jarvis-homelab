import { useCallback, useEffect, useState } from 'react';
import type { EndpointsHealthReport } from '../../interfaces';
import { getEndpointsHealth } from '../../services/system.service';
import { getErrorMessage } from '../../utils/errors';

export function useEndpointsHealth() {
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<EndpointsHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getEndpointsHealth({ signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setError(null);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(reason, { fallback: 'No se pudo verificar conectividad.' }));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick]);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadTick((n) => n + 1);
  }, []);

  return { data, loading, error, reload };
}
