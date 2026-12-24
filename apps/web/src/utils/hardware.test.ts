import { describe, expect, it } from 'vitest';
import type { SmartDiskStatus, SystemStatus } from '../interfaces';
import {
  buildHardwareSummary,
  hasSmartProblem,
  sensorLevel,
  severityVariant,
  smartCounterSeverity,
  smartDiskSeverity,
  summarizeSmart,
} from './hardware';

const disk = (overrides: Partial<SmartDiskStatus> = {}): SmartDiskStatus => ({
  name: 'sda',
  label: 'data',
  mountPoint: '/srv/data',
  byId: null,
  model: 'ST1000',
  serial: null,
  protocol: 'sata',
  powerMode: 'active',
  health: 'passed',
  temperatureC: 34,
  powerOnHours: 4200,
  wearPercent: 3,
  reallocatedSectors: 0,
  pendingSectors: 0,
  mediaErrors: 0,
  ...overrides,
});

describe('sensorLevel', () => {
  it('compares against the sensor own limits', () => {
    expect(sensorLevel({ currentC: 50, highC: 70, critC: 95 })).toBe('ok');
    expect(sensorLevel({ currentC: 70, highC: 70, critC: 95 })).toBe('high');
    expect(sensorLevel({ currentC: 95, highC: 70, critC: 95 })).toBe('critical');
  });

  it('is ok when the sensor reports no limits', () => {
    expect(sensorLevel({ currentC: 120, highC: null, critC: null })).toBe('ok');
    expect(sensorLevel({ currentC: 100, highC: null, critC: 90 })).toBe('critical');
  });
});

describe('smartCounterSeverity', () => {
  it('treats null and zero as ok', () => {
    expect(smartCounterSeverity('mediaErrors', null)).toBe('ok');
    expect(smartCounterSeverity('pendingSectors', 0)).toBe('ok');
  });

  it('escalates reallocated sectors at 5, others at 1', () => {
    expect(smartCounterSeverity('reallocatedSectors', 1)).toBe('warning');
    expect(smartCounterSeverity('reallocatedSectors', 5)).toBe('danger');
    expect(smartCounterSeverity('pendingSectors', 1)).toBe('danger');
    expect(smartCounterSeverity('mediaErrors', 2)).toBe('danger');
  });
});

describe('smartDiskSeverity', () => {
  it('is ok for a healthy, sleeping or unknown disk', () => {
    expect(smartDiskSeverity(disk())).toBe('ok');
    expect(smartDiskSeverity(disk({ health: 'standby', temperatureC: null }))).toBe('ok');
    expect(smartDiskSeverity(disk({ health: 'unknown' }))).toBe('ok');
  });

  it('flags failed health and error counters as danger', () => {
    expect(smartDiskSeverity(disk({ health: 'failed' }))).toBe('danger');
    expect(smartDiskSeverity(disk({ pendingSectors: 3 }))).toBe('danger');
    expect(smartDiskSeverity(disk({ mediaErrors: 1 }))).toBe('danger');
  });

  it('keeps the worst of warning-level findings', () => {
    expect(smartDiskSeverity(disk({ reallocatedSectors: 2 }))).toBe('warning');
    expect(smartDiskSeverity(disk({ wearPercent: 80 }))).toBe('warning');
    expect(smartDiskSeverity(disk({ temperatureC: 50 }))).toBe('warning');
    expect(smartDiskSeverity(disk({ temperatureC: 55, reallocatedSectors: 1 }))).toBe('danger');
    expect(hasSmartProblem(disk({ wearPercent: 95 }))).toBe(true);
  });
});

describe('summarizeSmart / severityVariant', () => {
  it('counts problematic disks and keeps the worst severity', () => {
    expect(summarizeSmart([disk(), disk({ name: 'sdb', reallocatedSectors: 1 }), disk({ name: 'sdc', health: 'failed' })])).toEqual({
      count: 2,
      total: 3,
      worst: 'danger',
    });
    expect(summarizeSmart([])).toEqual({ count: 0, total: 0, worst: 'ok' });
    expect(severityVariant('ok')).toBe('success');
    expect(severityVariant('warning')).toBe('warning');
  });
});

describe('buildHardwareSummary', () => {
  it('returns nulls for unavailable sections', () => {
    const status: Pick<SystemStatus, 'host' | 'gpu' | 'smart'> = {
      host: { available: false, reason: 'x' },
      gpu: { available: false, reason: 'no gpu' },
      smart: { available: false },
    };
    expect(buildHardwareSummary(status)).toEqual({
      cpuUsagePercent: null,
      memoryUsedPercent: null,
      gpuTemperatureC: null,
      smartProblems: null,
    });
  });

  it('reads CPU, RAM, GPU temperature and SMART problems', () => {
    const summary = buildHardwareSummary({
      host: {
        available: true,
        uptimeSeconds: 10,
        cpu: { cores: 8, model: 'Ryzen', loadAverage: [1, 1, 1], loadPerCore1m: 0.1, usagePercent: 14.2 },
        memory: { totalBytes: 100, availableBytes: 60, usedPercent: 40 },
        api: { rssBytes: 1, memoryLimitBytes: null, usedPercentOfLimit: null },
      },
      gpu: {
        available: true,
        name: 'RTX 2060',
        driverVersion: '580',
        temperatureC: 46,
        utilizationPercent: 12,
        memoryUtilizationPercent: 8,
        vramTotalBytes: 12,
        vramUsedBytes: 6,
        vramFreeBytes: 6,
        vramUsedPercent: 50,
        powerDrawWatts: 30,
        powerLimitWatts: 180,
        fanSpeedPercent: 35,
        pstate: 'P8',
        processes: [],
      },
      smart: { available: true, collectedAt: '2026-12-24T00:00:00Z', ageSeconds: 60, stale: false, disks: [disk({ mediaErrors: 1 })] },
    });
    expect(summary).toEqual({
      cpuUsagePercent: 14.2,
      memoryUsedPercent: 40,
      gpuTemperatureC: 46,
      smartProblems: { count: 1, total: 1, worst: 'danger' },
    });
  });

  it('treats a missing CPU usage (no hardware collector) as null', () => {
    const summary = buildHardwareSummary({
      host: {
        available: true,
        uptimeSeconds: 10,
        cpu: { cores: 8, model: 'Ryzen', loadAverage: [1, 1, 1], loadPerCore1m: 0.1 },
        memory: { totalBytes: 100, availableBytes: 60, usedPercent: 40 },
        api: { rssBytes: 1, memoryLimitBytes: null, usedPercentOfLimit: null },
      },
      gpu: { available: false },
      smart: { available: false },
    });
    expect(summary.cpuUsagePercent).toBeNull();
  });
});
