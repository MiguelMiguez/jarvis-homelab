import type { BackupStatus, SystemStatus } from '../interfaces';
import { api } from './api';

/** apps/api SystemController (`/system/*`, read-only L0). */

export function getSystemStatus(options: { signal?: AbortSignal } = {}): Promise<SystemStatus> {
  return api.get<SystemStatus>('/system/status', options);
}

export function getBackupStatus(options: { signal?: AbortSignal } = {}): Promise<BackupStatus> {
  return api.get<BackupStatus>('/system/backups', options);
}
