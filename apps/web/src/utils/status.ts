import type { TemperatureThresholds } from '../interfaces';
import type { StatusVariant } from '../types';

export interface UsageThresholds {
  warning: number;
  danger: number;
}

export const DEFAULT_USAGE_THRESHOLDS: UsageThresholds = { warning: 75, danger: 90 };

/** Maps a usage percentage to a status variant (for ProgressBar/Gauge/StatCard). */
export function usageStatus(percent: number, thresholds: UsageThresholds = DEFAULT_USAGE_THRESHOLDS): StatusVariant {
  if (percent >= thresholds.danger) return 'danger';
  if (percent >= thresholds.warning) return 'warning';
  return 'success';
}

/** API warns at 85 °C for CPU and GPU (system-status.service.ts). */
export const CPU_TEMPERATURE_THRESHOLDS: TemperatureThresholds = { warningC: 75, dangerC: 85 };
export const GPU_TEMPERATURE_THRESHOLDS: TemperatureThresholds = { warningC: 75, dangerC: 85 };
/** API warns at 55 °C for disks. */
export const DISK_TEMPERATURE_THRESHOLDS: TemperatureThresholds = { warningC: 45, dangerC: 55 };

/** Maps a temperature to a status variant; unknown readings are neutral. */
export function temperatureStatus(celsius: number | null | undefined, thresholds: TemperatureThresholds): StatusVariant {
  if (typeof celsius !== 'number' || !Number.isFinite(celsius)) return 'neutral';
  return usageStatus(celsius, { warning: thresholds.warningC, danger: thresholds.dangerC });
}

/** Like usageStatus but neutral when the value is not reported. */
export function optionalUsageStatus(percent: number | null | undefined): StatusVariant {
  return typeof percent === 'number' && Number.isFinite(percent) ? usageStatus(percent) : 'neutral';
}

/** Power draw as % of the limit; null when either value is missing or the limit is not positive. */
export function powerUsagePercent(drawWatts: number | null | undefined, limitWatts: number | null | undefined): number | null {
  if (typeof drawWatts !== 'number' || typeof limitWatts !== 'number' || !(limitWatts > 0) || !Number.isFinite(drawWatts)) {
    return null;
  }
  return Math.min(100, Math.max(0, (drawWatts / limitWatts) * 100));
}
