/**
 * Client-side safety limits. Values are UTF-16 code units (string length); for the ASCII/JSON the
 * API emits that is ~bytes, and it bounds memory either way.
 */

/** Max characters buffered while waiting for an SSE line terminator. */
export const SSE_MAX_BUFFER_CHARS = 1024 * 1024;

/** Max characters of `data:` accumulated for a single SSE event. */
export const SSE_MAX_EVENT_DATA_CHARS = 1024 * 1024;

/**
 * Voice (ADR-0008). The API accepts at most ~2.5 MB of decoded WAV (16 kHz mono 16-bit ≈ 80 s);
 * recording auto-stops at 60 s to stay well under it. Synthesis text is capped by the API DTO.
 */
export const VOICE_LIMITS = {
  sampleRate: 16_000,
  maxRecordingMs: 60_000,
  maxWavBytes: 2_500_000,
  synthesizeMaxChars: 1_000,
  language: 'es',
} as const;

/** Profile field bounds (mirror apps/api profile DTOs; the server stays the source of truth). */
export const PROFILE_LIMITS = {
  timezoneMax: 64,
  localeMin: 2,
  localeMax: 16,
  longTextMax: 4000,
  memoryContentMax: 500,
  memoryProjectMax: 64,
  knowledgeTitleMax: 200,
  knowledgeContentMax: 32_000,
  reminderTitleMax: 200,
} as const;
