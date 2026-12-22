const DEFAULT_API_BASE_URL = '/api/v1';

function normalizeBaseUrl(value: string | undefined): string {
  const base = value?.trim() || DEFAULT_API_BASE_URL;
  return base.endsWith('/') ? base.slice(0, -1) : base;
}

export const env = {
  apiBaseUrl: normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL),
} as const;
