/** Pure display formatters (es-AR). Never throw: invalid input renders a dash. */

const LOCALE = 'es-AR';
const DASH = '—';
const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;

const isFiniteNumber = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export function formatNumber(value: number | null | undefined, maximumFractionDigits = 0): string {
  if (!isFiniteNumber(value)) return DASH;
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits }).format(value);
}

/** 1.5 K, 2,3 M — for token counts and axis ticks. */
export function formatCompact(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return DASH;
  return new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

/** Binary units (1 KB = 1024 B), as `df`/Docker report. */
export function formatBytes(bytes: number | null | undefined, fractionDigits = 1): string {
  if (!isFiniteNumber(bytes) || bytes < 0) return DASH;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : fractionDigits;
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(value)} ${BYTE_UNITS[unit]}`;
}

/** 41.3 -> "41,3 %". */
export function formatPercent(value: number | null | undefined, fractionDigits = 1): string {
  if (!isFiniteNumber(value)) return DASH;
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: fractionDigits }).format(value)} %`;
}

/** 46.5 -> "46,5 °C". */
export function formatTemperature(celsius: number | null | undefined, fractionDigits = 1): string {
  if (!isFiniteNumber(celsius)) return DASH;
  return `${formatNumber(celsius, fractionDigits)} °C`;
}

/** 32.5 -> "32,5 W". */
export function formatWatts(watts: number | null | undefined, fractionDigits = 1): string {
  if (!isFiniteNumber(watts) || watts < 0) return DASH;
  return `${formatNumber(watts, fractionDigits)} W`;
}

/** Power-on hours: 4200 -> "4.200 h (175 d)"; below a day only hours. */
export function formatHours(hours: number | null | undefined): string {
  if (!isFiniteNumber(hours) || hours < 0) return DASH;
  const text = `${formatNumber(hours)} h`;
  return hours >= 24 ? `${text} (${formatNumber(Math.floor(hours / 24))} d)` : text;
}

export function formatUsd(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return DASH;
  const fractionDigits = Math.abs(value) > 0 && Math.abs(value) < 0.01 ? 4 : 2;
  return new Intl.NumberFormat(LOCALE, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

export function formatMs(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return DASH;
  return value >= 1000 ? `${formatNumber(value / 1000, 1)} s` : `${formatNumber(value)} ms`;
}

/** Compact duration: "3 d 4 h", "2 h 5 min", "45 s". */
export function formatDuration(totalSeconds: number | null | undefined): string {
  if (!isFiniteNumber(totalSeconds) || totalSeconds < 0) return DASH;
  const seconds = Math.floor(totalSeconds);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  if (minutes > 0) return `${minutes} min`;
  return `${seconds} s`;
}

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return DASH;
  return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'short', timeStyle: 'medium' }).format(date);
}

export function formatTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return DASH;
  return new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' }).format(date);
}

/** "hace 5 min", "en 3 h" relative to `now`. */
export function formatRelative(value: string | Date | null | undefined, now: Date = new Date()): string {
  const date = toDate(value);
  if (!date) return DASH;
  const diffSeconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(diffSeconds);
  const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
  if (abs < 60) return rtf.format(diffSeconds, 'second');
  if (abs < 3_600) return rtf.format(Math.round(diffSeconds / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(diffSeconds / 3_600), 'hour');
  return rtf.format(Math.round(diffSeconds / 86_400), 'day');
}

/** Short id for tables: first 8 chars of a UUID. */
export function shortId(id: string | null | undefined): string {
  return id ? id.slice(0, 8) : DASH;
}
