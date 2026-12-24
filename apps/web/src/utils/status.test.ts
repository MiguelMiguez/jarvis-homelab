import { describe, expect, it } from 'vitest';
import {
  CPU_TEMPERATURE_THRESHOLDS,
  DISK_TEMPERATURE_THRESHOLDS,
  optionalUsageStatus,
  powerUsagePercent,
  temperatureStatus,
  usageStatus,
} from './status';

describe('usageStatus', () => {
  it('maps percentages to success / warning / danger', () => {
    expect(usageStatus(10)).toBe('success');
    expect(usageStatus(75)).toBe('warning');
    expect(usageStatus(90)).toBe('danger');
  });
});

describe('optionalUsageStatus', () => {
  it('is neutral when not reported', () => {
    expect(optionalUsageStatus(null)).toBe('neutral');
    expect(optionalUsageStatus(undefined)).toBe('neutral');
    expect(optionalUsageStatus(95)).toBe('danger');
  });
});

describe('temperatureStatus', () => {
  it('applies the given thresholds', () => {
    expect(temperatureStatus(46, CPU_TEMPERATURE_THRESHOLDS)).toBe('success');
    expect(temperatureStatus(75, CPU_TEMPERATURE_THRESHOLDS)).toBe('warning');
    expect(temperatureStatus(85, CPU_TEMPERATURE_THRESHOLDS)).toBe('danger');
    expect(temperatureStatus(50, DISK_TEMPERATURE_THRESHOLDS)).toBe('warning');
  });

  it('is neutral without a reading', () => {
    expect(temperatureStatus(null, CPU_TEMPERATURE_THRESHOLDS)).toBe('neutral');
    expect(temperatureStatus(Number.NaN, CPU_TEMPERATURE_THRESHOLDS)).toBe('neutral');
  });
});

describe('powerUsagePercent', () => {
  it('returns draw as a clamped percentage of the limit', () => {
    expect(powerUsagePercent(46, 184)).toBe(25);
    expect(powerUsagePercent(250, 200)).toBe(100);
  });

  it('is null when a value is missing or the limit is not positive', () => {
    expect(powerUsagePercent(null, 184)).toBeNull();
    expect(powerUsagePercent(30, null)).toBeNull();
    expect(powerUsagePercent(30, 0)).toBeNull();
  });
});
