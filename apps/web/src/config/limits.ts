/**
 * Client-side safety limits. Values are UTF-16 code units (string length); for the ASCII/JSON the
 * API emits that is ~bytes, and it bounds memory either way.
 */

/** Max characters buffered while waiting for an SSE line terminator. */
export const SSE_MAX_BUFFER_CHARS = 1024 * 1024;

/** Max characters of `data:` accumulated for a single SSE event. */
export const SSE_MAX_EVENT_DATA_CHARS = 1024 * 1024;
