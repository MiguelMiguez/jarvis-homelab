const DAY_MS = 86_400_000;

/** YYYY-MM-DD of a Date in UTC. */
export function toUtcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** YYYY-MM of a Date in UTC. */
export function toUtcMonthString(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export interface DateRange {
  /** Inclusive UTC date (YYYY-MM-DD). */
  from: string;
  /** Exclusive UTC date (YYYY-MM-DD). */
  to: string;
}

/**
 * Last `days` UTC days including today: `to` is the next UTC midnight (exclusive, as the usage
 * API expects) and `from` is `days` days before it.
 */
export function lastDaysRange(days: number, now: Date = new Date()): DateRange {
  const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return {
    from: toUtcDateString(new Date(nextMidnight - days * DAY_MS)),
    to: toUtcDateString(new Date(nextMidnight)),
  };
}

/**
 * Value of <input type="datetime-local"> (local wall time, no offset) -> ISO 8601 with offset
 * (UTC), as the audit API requires. Empty/invalid -> undefined.
 */
export function localInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
