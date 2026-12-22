/** Mirrors apps/api/src/system DTOs. Section fields exist only when `available` is true. */

export interface SectionUnavailable {
  available: false;
  reason?: string;
}

/** A status section: either its data, or the reason it is missing. Data is never invented. */
export type Section<T extends object> = ({ available: true } & T) | SectionUnavailable;

export interface HostCpu {
  cores: number;
  model: string;
  /** 1, 5 and 15 min. */
  loadAverage: [number, number, number];
  loadPerCore1m: number;
}

export interface HostMemory {
  totalBytes: number;
  availableBytes: number;
  usedPercent: number;
}

export interface ApiProcessMemory {
  rssBytes: number;
  memoryLimitBytes: number | null;
  usedPercentOfLimit: number | null;
}

export type HostSection = Section<{
  uptimeSeconds: number;
  cpu: HostCpu;
  memory: HostMemory;
  api: ApiProcessMemory;
}>;

export interface DiskUsage {
  path: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPercent: number;
}

export type DisksSection = Section<{ items: DiskUsage[] }>;

export type DatabaseSection = Section<{ state: 'up' | 'down' }>;

export type ContainerHealth = 'healthy' | 'unhealthy' | 'starting' | 'none';

export interface ContainerSummary {
  name: string;
  image: string;
  /** running, exited, restarting, paused, created, dead */
  state: string;
  health: ContainerHealth;
  status: string;
  project: string | null;
  service: string | null;
}

export type ContainersSection = Section<{ items: ContainerSummary[] }>;

export interface RunningModel {
  id: string;
  sizeBytes: number;
  vramBytes: number;
  expiresAt: string | null;
}

export type OllamaSection = Section<{ loadedModels: RunningModel[] }>;

/** Not reachable yet (host agent, Phase 8): always unavailable today. */
export type GpuSection = Section<Record<never, never>>;

export interface BackupData {
  status: string;
  lastSuccessAt: string;
  ageSeconds: number;
  stale: boolean;
  snapshotCount: number;
  repository: string;
}

export type BackupStatus = Section<BackupData>;

export interface SystemStatus {
  status: 'ok' | 'degraded';
  checkedAt: string;
  warnings: string[];
  host: HostSection;
  disks: DisksSection;
  database: DatabaseSection;
  containers: ContainersSection;
  ollama: OllamaSection;
  gpu: GpuSection;
  backups: BackupStatus;
}
