import { DEFAULT_TIMEZONE } from '../profile/profile.service.js';
import { isValidTimeZone } from '../profile/locale.js';

export const NTFY_TOPIC_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidNtfyTopic(topic: string): boolean {
  return NTFY_TOPIC_RE.test(topic);
}

export interface LocalClock {
  dateKey: string;
  minuteKey: string;
  hour: number;
  minute: number;
  /** 0 = Sunday .. 6 = Saturday. */
  dayOfWeek: number;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Computes local date/time parts for a user's IANA timezone (fallback DEFAULT_TIMEZONE). */
export function getLocalClock(now: Date, timeZone?: string | null): LocalClock {
  const tz = timeZone && isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute')) % 60;
  const dateKey = `${year}-${month}-${day}`;
  const minuteKey = `${dateKey}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return {
    dateKey,
    minuteKey,
    hour,
    minute,
    dayOfWeek: WEEKDAY_INDEX[get('weekday')] ?? now.getUTCDay(),
  };
}

/** True when `localHour` falls within `[start, end)` (supports midnight wrap like `23 -> 8`). */
export function isWithinQuietHours(
  localHour: number,
  start: number | null | undefined,
  end: number | null | undefined,
): boolean {
  if (start === null || start === undefined || end === null || end === undefined) return false;
  if (start === end) return false;
  if (start < end) return localHour >= start && localHour < end;
  return localHour >= start || localHour < end;
}
