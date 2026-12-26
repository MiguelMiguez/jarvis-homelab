import { useCallback, useEffect, useState } from 'react';
import type { MetricsHistoryReport } from '../../interfaces';
import { getMetricsHistory } from '../../services/system.service';
import { getErrorMessage } from '../../utils/errors';

export type MetricsRangeHours = '6' | '24' | '168';

export const METRICS_RANGE_OPTIONS: readonly { value: MetricsRangeHours; label: string }[] = [
  { value: '6', label: '6 h' },
  { value: '24', label: '24 h' },
  { value: '168', label: '7 d' },
];

export function useMetricsHistory() {
  const [range, setRangeState] = useState<MetricsRangeHours>('24');
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<MetricsHistoryReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getMetricsHistory(Number(range), { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setError(null);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(reason, { fallback: 'No se pudo cargar el histórico.' }));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [range, reloadTick]);

  const setRange = useCallback((next: MetricsRangeHours) => {
    setLoading(true);
    setError(null);
    setRangeState(next);
  }, []);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadTick((n) => n + 1);
  }, []);

  return { range, setRange, data, loading, error, reload };
}
