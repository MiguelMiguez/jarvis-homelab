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
  /** Host CPU utilization (%) from /proc/stat; absent when the hardware collector has not run. */
  usagePercent?: number | null;
  /** Primary CPU temperature (°C). */
  temperatureC?: number | null;
}

export interface HostSwap {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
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
  /** Host swap from /proc/meminfo; null when unknown, absent without the hardware collector. */
  swap?: HostSwap | null;
  api: ApiProcessMemory;
}>;

export interface DiskUsage {
  path: string;
  label?: string;
  mounted?: boolean;
  fsType?: string | null;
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

export interface GpuProcess {
  pid: number;
  name: string;
  usedVramBytes: number;
}

export interface GpuMetrics {
  name: string;
  driverVersion: string;
  temperatureC: number | null;
  utilizationPercent: number | null;
  memoryUtilizationPercent: number | null;
  vramTotalBytes: number;
  vramUsedBytes: number;
  vramFreeBytes: number;
  vramUsedPercent: number;
  powerDrawWatts: number | null;
  powerLimitWatts: number | null;
  fanSpeedPercent: number | null;
  /** e.g. "P8". */
  pstate: string | null;
  processes: GpuProcess[];
}

export type GpuSection = Section<GpuMetrics>;

export interface TemperatureSensor {
  chip: string;
  label: string;
  currentC: number;
  highC: number | null;
  critC: number | null;
}

export interface TemperaturesSnapshot {
  /** Primary CPU temperature (°C). */
  cpuC: number | null;
  sensors: TemperatureSensor[];
}

export type TemperaturesSection = Section<TemperaturesSnapshot>;

export type SmartProtocol = 'nvme' | 'sata' | 'unknown';
export type SmartPowerMode = 'active' | 'standby' | 'unknown';
export type SmartHealth = 'passed' | 'failed' | 'standby' | 'unknown';

export interface SmartDiskStatus {
  name: string;
  label: string;
  mountPoint: string | null;
  /** /dev/disk/by-id entry. Admin only: null for other roles. */
  byId: string | null;
  model: string | null;
  /** Admin only: null for other roles. */
  serial: string | null;
  protocol: SmartProtocol;
  powerMode: SmartPowerMode;
  health: SmartHealth;
  temperatureC: number | null;
  powerOnHours: number | null;
  /** NVMe percentage_used or SATA SSD wear (%). */
  wearPercent: number | null;
  reallocatedSectors: number | null;
  pendingSectors: number | null;
  mediaErrors: number | null;
}

/** Stale when older than 2 h (SMART timer runs every 30 min). */
export type SmartSection = Section<{
  collectedAt: string;
  ageSeconds: number;
  stale: boolean;
  disks: SmartDiskStatus[];
}>;

export interface HardwareHost {
  cpuUsagePercent: number | null;
  swap: HostSwap | null;
}

export interface HostDiskSnapshot {
  path: string;
  label: string;
  mounted: boolean;
  fsType: string | null;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPercent: number;
}

/** Stale when older than 120 s (collector refreshes every 15 s). */
export type HardwareSection = Section<{
  collectedAt: string;
  ageSeconds: number;
  stale: boolean;
  host: HardwareHost;
  disks: HostDiskSnapshot[];
  gpu: GpuSection;
  temperatures: TemperaturesSnapshot;
}>;

/** GET /system/hardware. Not polled by the dashboard: /system/status already embeds the same data. */
export interface HardwareTelemetry {
  checkedAt: string;
  hardware: HardwareSection;
  smart: SmartSection;
}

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
  temperatures: TemperaturesSection;
  smart: SmartSection;
  backups: BackupStatus;
}

/* ---------- Frontend-only derivations (utils/hardware.ts, utils/status.ts) ---------- */

export interface TemperatureThresholds {
  warningC: number;
  dangerC: number;
}

/** Sensor with a synthetic row id for tables. */
export interface TemperatureSensorRow extends TemperatureSensor {
  id: string;
}

/** Sensor reading against its own high/crit limits. */
export type SensorLevel = 'ok' | 'high' | 'critical';

/** Worst problem found in a SMART disk. */
export type SmartSeverity = 'ok' | 'warning' | 'danger';

export type SmartCounter = 'reallocatedSectors' | 'pendingSectors' | 'mediaErrors';

export interface SmartProblemSummary {
  /** Disks with severity warning or danger. */
  count: number;
  total: number;
  worst: SmartSeverity;
}

/** Quick figures for the dashboard header; null = not reported. */
export interface HardwareSummary {
  cpuUsagePercent: number | null;
  memoryUsedPercent: number | null;
  gpuTemperatureC: number | null;
  smartProblems: SmartProblemSummary | null;
}

/* ---------- Stage 4: container logs, AdGuard stats, endpoints health, metrics history ---------- */

export interface ContainerLogsResult {
  container: string;
  lines: string[];
  truncated: boolean;
}

export interface AdguardDomainCount {
  domain: string;
  count: number;
}

export type AdguardStatsView = Section<{
  running: boolean;
  protectionEnabled: boolean;
  dnsAddresses: string[];
  totalQueries: number;
  blockedFiltering: number;
  blockedPercent: number;
  avgProcessingMs: number;
  topQueriedDomains: AdguardDomainCount[];
  topBlockedDomains: AdguardDomainCount[];
}>;

export type EndpointCategory = 'core' | 'ai' | 'home' | 'media' | 'dns' | 'voice' | 'vision';
export type EndpointStatus = 'up' | 'down' | 'unconfigured';

export interface EndpointHealthItem {
  id: string;
  name: string;
  category: EndpointCategory;
  configured: boolean;
  status: EndpointStatus;
  latencyMs: number | null;
  detail?: string;
}

export interface EndpointsHealthReport {
  checkedAt: string;
  totalConfigured: number;
  healthyCount: number;
  degradedCount: number;
  items: EndpointHealthItem[];
}

export interface MetricSamplePoint {
  capturedAt: string;
  cpuLoad1m: number | null;
  cpuUsagePct: number | null;
  cpuTempC: number | null;
  memoryUsedPct: number | null;
  diskRootPct: number | null;
  diskDataPct: number | null;
  gpuTempC: number | null;
  gpuUtilPct: number | null;
  gpuVramPct: number | null;
  containersRunning: number | null;
  containersUnhealthy: number | null;
  warningCount: number;
}

export interface MetricAnomaly {
  metric: string;
  severity: 'warning' | 'critical';
  message: string;
  currentValue: number;
  baselineValue: number | null;
}

export interface MetricsSummary {
  sampleCount: number;
  avgMemoryUsedPct: number | null;
  maxMemoryUsedPct: number | null;
  avgCpuUsagePct: number | null;
  maxGpuTempC: number | null;
  latestDiskRootPct: number | null;
  latestDiskDataPct: number | null;
}

export interface MetricsHistoryReport {
  hours: number;
  from: string;
  to: string;
  samples: MetricSamplePoint[];
  anomalies: MetricAnomaly[];
  summary: MetricsSummary;
}
