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
