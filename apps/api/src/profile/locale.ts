export const DEFAULT_TIMEZONE = 'America/Argentina/Buenos_Aires';
export const DEFAULT_LOCALE = 'es-AR';

export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Well-formed BCP 47 tag that the runtime can format with (not just syntactically valid). */
export function isValidLocale(locale: string): boolean {
  try {
    const [canonical] = Intl.getCanonicalLocales(locale);
    return canonical !== undefined && Intl.DateTimeFormat.supportedLocalesOf(canonical).length > 0;
  } catch {
    return false;
  }
}

/**
 * Formats `date` in the user's locale/timezone. Stored profiles may predate validation, so an
 * invalid locale or timezone falls back to the defaults instead of breaking the caller.
 */
export function formatLocalDateTime(
  date: Date,
  locale: string,
  timeZone: string,
  options: Pick<Intl.DateTimeFormatOptions, 'dateStyle' | 'timeStyle'>,
): string {
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(date);
  } catch {
    try {
      return new Intl.DateTimeFormat(DEFAULT_LOCALE, { ...options, timeZone }).format(date);
    } catch {
      return new Intl.DateTimeFormat(DEFAULT_LOCALE, { ...options, timeZone: DEFAULT_TIMEZONE }).format(date);
    }
  }
}

const LOCAL_DATETIME_NO_TZ_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/;
const HAS_TZ_SUFFIX_RE = /(?:Z|[+-]\d{2}:\d{2})$/i;
const SPACE_DATETIME_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2})?)$/;

function pad2(n: number): string {
  return String(Math.trunc(Math.abs(n))).padStart(2, '0');
}

function formatOffsetMinutes(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(Math.trunc(offsetMinutes));
  return `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

/**
 * Computes the UTC offset in minutes for `timeZone` at the approximate instant `utcDate`.
 * Uses Intl.DateTimeFormat parts (no external libraries). Returns null if `timeZone` is invalid.
 */
function getTimeZoneOffsetMinutes(utcDate: Date, timeZone: string): number | null {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = formatter.formatToParts(utcDate);
    const get = (type: Intl.DateTimeFormatPartTypes): number =>
      Number(parts.find((p) => p.type === type)?.value ?? Number.NaN);
    const y = get('year');
    const m = get('month');
    const d = get('day');
    let h = get('hour');
    const min = get('minute');
    const s = get('second');
    if ([y, m, d, h, min, s].some((n) => !Number.isFinite(n))) return null;
    if (h === 24) h = 0;
    const asUtcMs = Date.UTC(y, m - 1, d, h, min, s);
    return Math.round((asUtcMs - utcDate.getTime()) / 60_000);
  } catch {
    return null;
  }
}

/**
 * Normalizes a reminder `dueAt` string:
 * - Converts `YYYY-MM-DD HH:MM(:SS)?` space separator to `T` (appending `:00` when seconds are omitted).
 * - Preserves strings that already include `Z` or `[+-]HH:MM`.
 * - For local datetimes without timezone offset, appends the real offset of `timeZone` at that date
 *   (falling back to `DEFAULT_TIMEZONE` if `timeZone` is invalid).
 */
export function normalizeReminderDueAt(raw: string, timeZone: string = DEFAULT_TIMEZONE): string {
  const trimmed = raw.trim();
  const withT = SPACE_DATETIME_RE.test(trimmed) ? trimmed.replace(' ', 'T') : trimmed;
  if (HAS_TZ_SUFFIX_RE.test(withT)) return withT;

  const match = LOCAL_DATETIME_NO_TZ_RE.exec(withT);
  if (!match) return withT;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const secondsPart = match[6] ?? '00';
  const base = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${secondsPart}`;

  const approxUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (Number.isNaN(approxUtc.getTime())) return withT;

  const safeTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const initialOffset = getTimeZoneOffsetMinutes(approxUtc, safeTz);
  if (initialOffset === null) return base;
  // Second pass handles DST boundaries accurately.
  const refinedUtc = new Date(approxUtc.getTime() - initialOffset * 60_000);
  const offset = getTimeZoneOffsetMinutes(refinedUtc, safeTz) ?? initialOffset;
  return `${base}${formatOffsetMinutes(offset)}`;
}
