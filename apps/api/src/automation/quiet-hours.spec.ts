import { getLocalClock, isValidNtfyTopic, isWithinQuietHours } from './quiet-hours.js';

describe('quiet-hours helpers', () => {
  it('evaluates normal and overnight quiet-hour windows accurately', () => {
    expect(isWithinQuietHours(23, 23, 8)).toBe(true);
    expect(isWithinQuietHours(3, 23, 8)).toBe(true);
    expect(isWithinQuietHours(7, 23, 8)).toBe(true);
    expect(isWithinQuietHours(8, 23, 8)).toBe(false);
    expect(isWithinQuietHours(15, 23, 8)).toBe(false);

    expect(isWithinQuietHours(13, 13, 15)).toBe(true);
    expect(isWithinQuietHours(15, 13, 15)).toBe(false);
    expect(isWithinQuietHours(12, null, 8)).toBe(false);
    expect(isWithinQuietHours(12, 8, 8)).toBe(false);
  });

  it('computes local clock parts in Argentina timezone and validates ntfy topics', () => {
    // 2026-12-26T11:30:00Z === Saturday 08:30 America/Argentina/Buenos_Aires (UTC-3)
    const clock = getLocalClock(new Date('2026-12-26T11:30:00.000Z'), 'America/Argentina/Buenos_Aires');
    expect(clock).toEqual({
      dateKey: '2026-12-26',
      minuteKey: '2026-12-26T08:30',
      hour: 8,
      minute: 30,
      dayOfWeek: 6,
    });
    expect(isValidNtfyTopic('jarvis-miguel_01')).toBe(true);
    expect(isValidNtfyTopic('bad/topic')).toBe(false);
    expect(isValidNtfyTopic('')).toBe(false);
  });
});
