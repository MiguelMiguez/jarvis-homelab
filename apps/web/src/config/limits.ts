/**
 * Client-side safety limits. Values are UTF-16 code units (string length); for the ASCII/JSON the
 * API emits that is ~bytes, and it bounds memory either way.
 */

/** Max characters buffered while waiting for an SSE line terminator. */
export const SSE_MAX_BUFFER_CHARS = 1024 * 1024;

/** Max characters of `data:` accumulated for a single SSE event. */
export const SSE_MAX_EVENT_DATA_CHARS = 1024 * 1024;

/** Profile field bounds (mirror apps/api profile DTOs; the server stays the source of truth). */
export const PROFILE_LIMITS = {
  timezoneMax: 64,
  localeMin: 2,
  localeMax: 16,
  longTextMax: 4000,
  memoryContentMax: 500,
  reminderTitleMax: 200,
} as const;
