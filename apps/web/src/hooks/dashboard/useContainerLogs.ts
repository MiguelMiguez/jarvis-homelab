import { useCallback, useEffect, useState } from 'react';
import type { ContainerLogsResult } from '../../interfaces';
import { getContainerLogs } from '../../services/system.service';
import { getErrorMessage } from '../../utils/errors';

export type ContainerLogTail = '50' | '100' | '200';

export const CONTAINER_LOG_TAIL_OPTIONS: readonly { value: ContainerLogTail; label: string }[] = [
  { value: '50', label: '50' },
  { value: '100', label: '100' },
  { value: '200', label: '200' },
];

export function useContainerLogs() {
  const [container, setContainer] = useState<string | null>(null);
  const [tail, setTailState] = useState<ContainerLogTail>('100');
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<ContainerLogsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!container) return undefined;
    const controller = new AbortController();
    getContainerLogs(container, Number(tail), { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setError(null);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(getErrorMessage(reason, { fallback: 'No se pudieron leer los logs.' }));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [container, tail, reloadTick]);

  const open = useCallback((name: string) => {
    setData(null);
    setError(null);
    setLoading(true);
    setContainer(name);
  }, []);

  const close = useCallback(() => {
    setContainer(null);
    setData(null);
    setError(null);
    setLoading(false);
  }, []);

  const setTail = useCallback((next: ContainerLogTail) => {
    setLoading(true);
    setError(null);
    setTailState(next);
  }, []);

  const refresh = useCallback(() => {
    if (!container) return;
    setLoading(true);
    setError(null);
    setReloadTick((n) => n + 1);
  }, [container]);

  return { container, tail, setTail, data, loading, error, open, close, refresh };
}
