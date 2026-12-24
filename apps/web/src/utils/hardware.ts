import type {
  HardwareSummary,
  SensorLevel,
  SmartCounter,
  SmartDiskStatus,
  SmartProblemSummary,
  SmartSeverity,
  SystemStatus,
  TemperatureSensor,
} from '../interfaces';
import type { StatusVariant } from '../types';
import { DISK_TEMPERATURE_THRESHOLDS } from './status';

/** Pure hardware derivations for the dashboard (thresholds aligned with system-status.service.ts). */

/** API warns from 5 reallocated sectors; any reallocation is already worth a look. */
export const SMART_REALLOCATED_DANGER = 5;
export const SMART_WEAR_WARNING_PERCENT = 75;
export const SMART_WEAR_DANGER_PERCENT = 90;

const SEVERITY_RANK: Record<SmartSeverity, number> = { ok: 0, warning: 1, danger: 2 };

const worse = (a: SmartSeverity, b: SmartSeverity): SmartSeverity => (SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a);

/** Sensor against its own limits: crítico ≥ critC, alto ≥ highC, otherwise ok. */
export function sensorLevel(sensor: Pick<TemperatureSensor, 'currentC' | 'highC' | 'critC'>): SensorLevel {
  if (sensor.critC !== null && sensor.currentC >= sensor.critC) return 'critical';
  if (sensor.highC !== null && sensor.currentC >= sensor.highC) return 'high';
  return 'ok';
}

/**
 * Severity of a SMART error counter: null/0 = ok. Pending sectors and media errors are always
 * danger; reallocated sectors are a warning until SMART_REALLOCATED_DANGER.
 */
export function smartCounterSeverity(counter: SmartCounter, value: number | null): SmartSeverity {
  if (value === null || value <= 0) return 'ok';
  if (counter === 'reallocatedSectors') return value >= SMART_REALLOCATED_DANGER ? 'danger' : 'warning';
  return 'danger';
}

export function smartWearSeverity(wearPercent: number | null): SmartSeverity {
  if (wearPercent === null) return 'ok';
  if (wearPercent >= SMART_WEAR_DANGER_PERCENT) return 'danger';
  if (wearPercent >= SMART_WEAR_WARNING_PERCENT) return 'warning';
  return 'ok';
}

export function smartTemperatureSeverity(temperatureC: number | null): SmartSeverity {
  if (temperatureC === null) return 'ok';
  if (temperatureC >= DISK_TEMPERATURE_THRESHOLDS.dangerC) return 'danger';
  if (temperatureC >= DISK_TEMPERATURE_THRESHOLDS.warningC) return 'warning';
  return 'ok';
}

/** Worst problem of a disk. `standby`/`unknown` health are not problems (disk asleep / no data). */
export function smartDiskSeverity(disk: SmartDiskStatus): SmartSeverity {
  let severity: SmartSeverity = disk.health === 'failed' ? 'danger' : 'ok';
  severity = worse(severity, smartCounterSeverity('reallocatedSectors', disk.reallocatedSectors));
  severity = worse(severity, smartCounterSeverity('pendingSectors', disk.pendingSectors));
  severity = worse(severity, smartCounterSeverity('mediaErrors', disk.mediaErrors));
  severity = worse(severity, smartWearSeverity(disk.wearPercent));
  return worse(severity, smartTemperatureSeverity(disk.temperatureC));
}

export function hasSmartProblem(disk: SmartDiskStatus): boolean {
  return smartDiskSeverity(disk) !== 'ok';
}

export function summarizeSmart(disks: readonly SmartDiskStatus[]): SmartProblemSummary {
  let count = 0;
  let worst: SmartSeverity = 'ok';
  for (const disk of disks) {
    const severity = smartDiskSeverity(disk);
    if (severity !== 'ok') count += 1;
    worst = worse(worst, severity);
  }
  return { count, total: disks.length, worst };
}

/** Badge/cell variant for a severity. */
export function severityVariant(severity: SmartSeverity): StatusVariant {
  return severity === 'ok' ? 'success' : severity;
}

/** Quick figures for the summary row; every value is null when its source is unavailable. */
export function buildHardwareSummary(status: Pick<SystemStatus, 'host' | 'gpu' | 'smart'>): HardwareSummary {
  const { host, gpu, smart } = status;
  return {
    cpuUsagePercent: host.available ? (host.cpu.usagePercent ?? null) : null,
    memoryUsedPercent: host.available ? host.memory.usedPercent : null,
    gpuTemperatureC: gpu.available ? gpu.temperatureC : null,
    smartProblems: smart.available ? summarizeSmart(smart.disks) : null,
  };
}
