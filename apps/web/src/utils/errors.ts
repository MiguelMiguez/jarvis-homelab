import { isApiError } from '../services/api';

export interface ErrorMessageOverrides {
  byStatus?: Partial<Record<number, string>>;
  byCode?: Partial<Record<string, string>>;
  fallback?: string;
}

const GENERIC_ERROR = 'Ocurrió un error inesperado';

/**
 * True when a lazy route chunk failed to download (offline, or a new deploy removed the old
 * hashed file). React.lazy caches the rejection, so only a page reload recovers.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError/i.test(
    `${error.name} ${error.message}`,
  );
}

/** User-facing message for any thrown value; screens can override per status/code. */
export function getErrorMessage(error: unknown, overrides: ErrorMessageOverrides = {}): string {
  if (isApiError(error)) {
    return (
      overrides.byCode?.[error.code] ??
      overrides.byStatus?.[error.status] ??
      error.message ??
      overrides.fallback ??
      GENERIC_ERROR
    );
  }
  return overrides.fallback ?? GENERIC_ERROR;
}
