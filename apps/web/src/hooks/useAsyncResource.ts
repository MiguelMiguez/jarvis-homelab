import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { isAbortError } from '../services/api';
import { getErrorMessage } from '../utils/errors';

export interface AsyncResource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
  /** Local update after a mutation (optimistic or server echo). */
  setData: Dispatch<SetStateAction<T | null>>;
}

/**
 * One-shot loader keyed by `key`: refetches when the key changes, aborts stale requests, and
 * stays idle while `key` is null (e.g. nothing selected, or role not allowed).
 */
export function useAsyncResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  key: string | null,
  errorFallback = 'No se pudieron cargar los datos',
): AsyncResource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(key !== null);
  const [nonce, setNonce] = useState(0);

  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    Promise.resolve()
      .then(() => {
        setLoading(true);
        setError(null);
        return fetcherRef.current(controller.signal);
      })
      .then((result) => setData(result))
      .catch((reason: unknown) => {
        if (controller.signal.aborted || isAbortError(reason)) return;
        setError(getErrorMessage(reason, { fallback: errorFallback }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [key, nonce, errorFallback]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  return { data, error, loading: key !== null && loading, reload, setData };
}
