import type {
  AdguardStatsView,
  BackupStatus,
  ContainerLogsResult,
  EndpointsHealthReport,
  HardwareTelemetry,
  MetricsHistoryReport,
  SystemStatus,
} from '../interfaces';
import { api } from './api';

/** apps/api SystemController (`/system/*`, read-only L0). */

/** Full status, including host CPU/swap, disks, GPU, temperatures and SMART (single request for the dashboard). */
export function getSystemStatus(options: { signal?: AbortSignal } = {}): Promise<SystemStatus> {
  return api.get<SystemStatus>('/system/status', options);
}

/**
 * Raw hardware + SMART telemetry with the hardware snapshot's own `stale`/`ageSeconds`.
 * The dashboard does not poll it: /system/status embeds the same data and reports a stale
 * hardware snapshot in `warnings`.
 */
export function getHardwareTelemetry(options: { signal?: AbortSignal } = {}): Promise<HardwareTelemetry> {
  return api.get<HardwareTelemetry>('/system/hardware', options);
}

export function getBackupStatus(options: { signal?: AbortSignal } = {}): Promise<BackupStatus> {
  return api.get<BackupStatus>('/system/backups', options);
}

export function getContainerLogs(
  name: string,
  tail = 80,
  options: { signal?: AbortSignal } = {},
): Promise<ContainerLogsResult> {
  return api.get<ContainerLogsResult>(`/system/containers/${encodeURIComponent(name)}/logs?tail=${tail}`, options);
}

export function getAdguardStats(options: { signal?: AbortSignal } = {}): Promise<AdguardStatsView> {
  return api.get<AdguardStatsView>('/system/adguard', options);
}

export function getEndpointsHealth(options: { signal?: AbortSignal } = {}): Promise<EndpointsHealthReport> {
  return api.get<EndpointsHealthReport>('/system/endpoints', options);
}

export function getMetricsHistory(
  hours = 24,
  options: { signal?: AbortSignal } = {},
): Promise<MetricsHistoryReport> {
  return api.get<MetricsHistoryReport>(`/system/metrics/history?hours=${hours}`, options);
}
