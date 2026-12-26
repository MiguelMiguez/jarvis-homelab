import { useCallback, useEffect, useState } from 'react';
import type { AdguardStatsView } from '../../interfaces';
import { getAdguardStats } from '../../services/system.service';
import { getErrorMessage } from '../../utils/errors';

export function useAdguardStats(enabled: boolean) {
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<AdguardStatsView | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    getAdguardStats({ signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setError(null);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(reason, { fallback: 'No se pudo consultar AdGuard Home.' }));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [enabled, reloadTick]);

  const reload = useCallback(() => {
    if (!enabled) return;
    setLoading(true);
    setError(null);
    setReloadTick((n) => n + 1);
  }, [enabled]);

  return { data, loading, error, reload };
}
