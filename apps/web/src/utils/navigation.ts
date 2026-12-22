import { ROUTES } from '../config/routes';
import type { AppNavSection, UserRole } from '../interfaces';

/**
 * Post-login target from the router state (`from`, set by ProtectedRoute). Only same-app absolute
 * paths are accepted: no scheme, no protocol-relative `//host`, and no backslashes or control
 * characters (browsers normalize `/\host` to `//host`). Anything else falls back to the dashboard.
 */
export function safeRedirectTarget(state: unknown): string {
  const from = typeof state === 'object' && state !== null ? (state as { from?: unknown }).from : undefined;
  if (typeof from !== 'string' || from.length > 2048) return ROUTES.dashboard;
  // oxlint-disable-next-line no-control-regex
  const unsafe = !from.startsWith('/') || from.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(from);
  const isLogin = from === ROUTES.login || from.startsWith(`${ROUTES.login}?`) || from.startsWith(`${ROUTES.login}/`);
  return unsafe || isLogin ? ROUTES.dashboard : from;
}

/** Drops nav items the role cannot access, and sections left empty. */
export function filterNavSections(
  sections: readonly AppNavSection[],
  role: UserRole | undefined,
): AppNavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !item.roles || (role !== undefined && item.roles.includes(role))),
    }))
    .filter((section) => section.items.length > 0);
}
