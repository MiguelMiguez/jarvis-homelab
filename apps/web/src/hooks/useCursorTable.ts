import { useCallback, useEffect, useRef, useState } from 'react';
import type { TablePaginationModel } from '../components/Table';
import type { CursorPage } from '../interfaces';
import { isAbortError } from '../services/api';
import { getErrorMessage } from '../utils/errors';

export interface CursorFetchArgs<TFilters> {
  cursor?: string;
  limit: number;
  filters: TFilters;
}

export type CursorFetcher<T, TFilters> = (args: CursorFetchArgs<TFilters>, signal: AbortSignal) => Promise<CursorPage<T>>;

export interface UseCursorTableResult<T, TFilters> {
  rows: T[];
  loading: boolean;
  error: string | null;
  paginationModel: TablePaginationModel;
  setPaginationModel: (model: TablePaginationModel) => void;
  /** Cursor APIs do not return totals: the grid shows "unknown total" with next/prev only. */
  hasNextPage: boolean;
  filters: TFilters;
  setFilters: (filters: TFilters) => void;
  refetch: () => void;
}

/**
 * Server pagination over cursor-based endpoints (`{ items, nextCursor }`). Remembers the cursor
 * of every visited page so the grid can go back; changing filters or page size restarts at page 0.
 */
export function useCursorTable<T, TFilters extends object>(
  fetchPage: CursorFetcher<T, TFilters>,
  options: { pageSize?: number; initialFilters: TFilters; enabled?: boolean },
): UseCursorTableResult<T, TFilters> {
  const { pageSize = 25, initialFilters, enabled = true } = options;
  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [paginationModel, setModel] = useState<TablePaginationModel>({ page: 0, pageSize });
  const [hasNextPage, setHasNextPage] = useState(false);
  const [filters, setFiltersState] = useState<TFilters>(initialFilters);
  const [nonce, setNonce] = useState(0);

  /** cursors[n] = cursor that loads page n (undefined for page 0). */
  const cursors = useRef<Array<string | undefined>>([undefined]);
  const fetchRef = useRef(fetchPage);
  useEffect(() => {
    fetchRef.current = fetchPage;
  });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { page, pageSize: limit } = paginationModel;
    const cursor = cursors.current[page];

    Promise.resolve()
      .then(() => {
        setLoading(true);
        setError(null);
        return fetchRef.current({ cursor, limit, filters }, controller.signal);
      })
      .then((result) => {
        cursors.current[page + 1] = result.nextCursor ?? undefined;
        setRows(result.items);
        setHasNextPage(result.nextCursor !== null);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || isAbortError(reason)) return;
        setError(getErrorMessage(reason, { fallback: 'No se pudieron cargar los datos' }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [paginationModel, filters, nonce, enabled]);

  const setPaginationModel = useCallback((next: TablePaginationModel) => {
    setModel((current) => {
      if (next.pageSize !== current.pageSize) {
        cursors.current = [undefined];
        return { page: 0, pageSize: next.pageSize };
      }
      // Only pages whose cursor is known are reachable (the grid allows +1 when hasNextPage).
      return next.page < cursors.current.length ? next : current;
    });
  }, []);

  const setFilters = useCallback((next: TFilters) => {
    cursors.current = [undefined];
    setFiltersState(next);
    setModel((current) => ({ ...current, page: 0 }));
  }, []);

  /** Reloads from the first page (newest items). */
  const refetch = useCallback(() => {
    cursors.current = [undefined];
    setModel((current) => ({ ...current, page: 0 }));
    setNonce((value) => value + 1);
  }, []);

  return { rows, loading: enabled && loading, error, paginationModel, setPaginationModel, hasNextPage, filters, setFilters, refetch };
}
