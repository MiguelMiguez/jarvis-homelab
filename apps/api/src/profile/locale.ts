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
