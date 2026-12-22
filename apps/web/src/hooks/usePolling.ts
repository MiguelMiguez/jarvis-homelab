import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError } from '../services/api';
import { getErrorMessage } from '../utils/errors';
import { usePageVisibility } from './usePageVisibility';

export interface PollingOptions {
  /** Milliseconds between the end of one request and the next; 0 disables polling (manual refresh only). */
  intervalMs: number;
  enabled?: boolean;
  /** Stop while the tab is hidden and refresh immediately when it becomes visible again. */
  pauseWhenHidden?: boolean;
  errorFallback?: string;
}

export interface PollingResult<T> {
  data: T | null;
  /** Last error; previous data is kept so the UI can show stale values with a warning. */
  error: string | null;
  /** True until the first response (success or error). */
  loading: boolean;
  /** A request is in flight (initial or refresh). */
  fetching: boolean;
  updatedAt: Date | null;
  /** Polling is paused because the tab is hidden. */
  paused: boolean;
  refresh: () => void;
}

/**
 * Generic polling with no overlapping requests (next request is scheduled after the previous one
 * settles) and AbortController cleanup.
 */
export function usePolling<T>(fetcher: (signal: AbortSignal) => Promise<T>, options: PollingOptions): PollingResult<T> {
  const { intervalMs, enabled = true, pauseWhenHidden = true, errorFallback = 'No se pudieron cargar los datos' } = options;
  const visible = usePageVisibility();
  const paused = pauseWhenHidden && !visible;
  const active = enabled && !paused;

  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [nonce, setNonce] = useState(0);

  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer: number | undefined;

    const run = () => {
      setFetching(true);
      fetcherRef
        .current(controller.signal)
        .then((result) => {
          setData(result);
          setError(null);
          setUpdatedAt(new Date());
        })
        .catch((reason: unknown) => {
          if (controller.signal.aborted || isAbortError(reason)) return;
          setError(getErrorMessage(reason, { fallback: errorFallback }));
        })
        .finally(() => {
          if (controller.signal.aborted) return;
          setLoading(false);
          setFetching(false);
          if (intervalMs > 0) timer = window.setTimeout(run, intervalMs);
        });
    };

    // Deferred so no state update happens synchronously inside the effect body.
    timer = window.setTimeout(run, 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [active, intervalMs, nonce, errorFallback]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  return { data, error, loading, fetching, updatedAt, paused, refresh };
}
