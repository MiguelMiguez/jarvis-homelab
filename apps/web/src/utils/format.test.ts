import { describe, expect, it } from 'vitest';
import { lastDaysRange, localInputToIso } from './dateRange';
import { formatBytes, formatDuration, formatHours, formatPercent, formatRelative, formatTemperature, formatUsd, formatWatts, shortId } from './format';
import { parseJsonObject, toPrettyJson } from './json';

describe('hardware formatters', () => {
  it('formats temperatures, watts and power-on hours', () => {
    expect(formatTemperature(46.5)).toBe('46,5 °C');
    expect(formatTemperature(null)).toBe('—');
    expect(formatWatts(32.5)).toBe('32,5 W');
    expect(formatWatts(-1)).toBe('—');
    expect(formatHours(12)).toBe('12 h');
    expect(formatHours(12_000)).toBe('12.000 h (500 d)');
    expect(formatHours(null)).toBe('—');
  });
});

describe('formatBytes', () => {
  it('uses binary units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1,5 KB');
    expect(formatBytes(16 * 1024 ** 3)).toBe('16 GB');
  });

  it('renders a dash for invalid input', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(-1)).toBe('—');
    expect(formatBytes(Number.NaN)).toBe('—');
  });
});

describe('formatDuration', () => {
  it('keeps the two most significant units', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(3_900)).toBe('1 h 5 min');
    expect(formatDuration(3 * 86_400 + 4 * 3_600 + 59)).toBe('3 d 4 h');
  });
});

describe('formatPercent / formatUsd / shortId', () => {
  it('formats with es-AR separators', () => {
    expect(formatPercent(41.34)).toBe('41,3 %');
    expect(formatUsd(0.004)).toContain('0,0040');
    expect(shortId('0193c1b2-aaaa-bbbb')).toBe('0193c1b2');
  });
});

describe('formatRelative', () => {
  it('describes past and future offsets', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    expect(formatRelative('2026-12-21T11:55:00Z', now)).toBe('hace 5 minutos');
    expect(formatRelative('2026-12-21T15:00:00Z', now)).toBe('dentro de 3 horas');
  });
});

describe('lastDaysRange', () => {
  it('ends at the next UTC midnight (exclusive)', () => {
    expect(lastDaysRange(7, new Date('2026-12-21T23:30:00Z'))).toEqual({ from: '2026-12-15', to: '2026-12-22' });
  });
});

describe('localInputToIso', () => {
  it('returns undefined for empty or invalid values', () => {
    expect(localInputToIso('')).toBeUndefined();
    expect(localInputToIso('not-a-date')).toBeUndefined();
    expect(localInputToIso('2026-12-21T10:00')).toMatch(/Z$/);
  });
});

describe('json helpers', () => {
  it('pretty-prints and survives cycles', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(toPrettyJson(cyclic)).toContain('[circular]');
    expect(toPrettyJson(undefined)).toBe('—');
  });

  it('accepts only JSON objects as tool arguments', () => {
    expect(parseJsonObject('')).toEqual({ ok: true, value: {} });
    expect(parseJsonObject('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(parseJsonObject('[1]').ok).toBe(false);
    expect(parseJsonObject('{').ok).toBe(false);
  });
});
