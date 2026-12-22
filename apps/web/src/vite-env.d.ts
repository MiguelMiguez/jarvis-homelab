/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the versioned API. Default: '/api/v1' (same origin; Caddy in prod, Vite proxy in dev). */
  readonly VITE_API_BASE_URL?: string;
  /** Dev only, read by vite.config.ts (not by client code): where `/api` is proxied. */
  readonly VITE_DEV_API_PROXY_TARGET?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** apps/web package.json version, injected by Vite `define`. */
declare const __APP_VERSION__: string;
