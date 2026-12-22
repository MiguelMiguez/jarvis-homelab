import type { Breakpoint } from '../types';

/**
 * "Below breakpoint" media queries for components that must switch behaviour in JS (e.g. DataGrid
 * column visibility, which CSS cannot drive). Keep in sync with --breakpoint-* and the
 * `@media (max-width: …)` overrides in index.css.
 */
export const BREAKPOINT_MAX_QUERIES: Readonly<Record<Breakpoint, string>> = {
  sm: '(max-width: 40rem)',
  md: '(max-width: 64rem)',
};
