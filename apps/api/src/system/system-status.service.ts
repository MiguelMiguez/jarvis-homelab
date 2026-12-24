import { Inject, Injectable } from '@nestjs/common';
import { LlmRouter } from '../ai/llm-router.js';
import { OllamaProvider, type RunningModel } from '../ai/providers/ollama.provider.js';
import { AppConfigService } from '../config/app-config.service.js';
import type { UserRole } from '../generated/prisma/client.js';
import {
  DOCKER_READ_CLIENT,
  type ContainerSummary,
  type DockerReadClient,
} from '../integrations/docker/docker-read-client.js';
import { BackupStatusService, backupStatusForRole, type BackupStatus, type BackupStatusView } from './backup-status.service.js';
import {
  HardwareTelemetryService,
  smartStatusForRole,
  type GpuSnapshot,
  type HardwareStatus,
  type HostSwapMetrics,
  type SmartStatus,
  type TemperaturesSnapshot,
} from './hardware-telemetry.service.js';
import { HealthService } from './health.service.js';
import { nodeHostReader, readDiskUsage, readHostMetrics, type DiskUsage, type HostMetrics, type HostReader } from './host-metrics.js';

export const HOST_READER = Symbol('HOST_READER');
export const STATUS_CACHE_MS = 5_000;
export const DISK_WARNING_PERCENT = 90;
export const API_MEMORY_WARNING_PERCENT = 90;
export const GPU_TEMP_WARNING_C = 85;
export const CPU_TEMP_WARNING_C = 85;
export const DISK_TEMP_WARNING_C = 55;
export const SMART_REALLOCATED_WARNING_THRESHOLD = 5;
const SECTION_TIMEOUT_MS = 4_000;

export type Section<T> = ({ available: true } & T) | { available: false; reason: string };

export interface EnrichedHostMetrics extends Omit<HostMetrics, 'cpu'> {
  cpu: HostMetrics['cpu'] & { usagePercent?: number | null; temperatureC?: number | null };
  swap?: HostSwapMetrics | null;
}

export interface EnrichedDiskUsage extends DiskUsage {
  label?: string;
  mounted?: boolean;
  fsType?: string | null;
}

export interface SystemStatus {
  status: 'ok' | 'degraded';
  checkedAt: string;
  warnings: string[];
  host: Section<EnrichedHostMetrics>;
  disks: Section<{ items: EnrichedDiskUsage[] }>;
  database: Section<{ state: 'up' | 'down' }>;
  containers: Section<{ items: ContainerSummary[] }>;
  ollama: Section<{ loadedModels: RunningModel[] }>;
  gpu: GpuSnapshot;
  temperatures: Section<TemperaturesSnapshot>;
  smart: SmartStatus;
  backups: BackupStatus;
}

/** Client-facing status: backups repository & SMART serial/byId redacted for non-admin roles. */
export type SystemStatusView = Omit<SystemStatus, 'backups'> & { backups: BackupStatusView };

const unavailable = (reason: string) => ({ available: false as const, reason });

async function section<T>(load: (signal: AbortSignal) => Promise<T>, onError: string): Promise<Section<T>> {
  try {
    return { available: true, ...(await load(AbortSignal.timeout(SECTION_TIMEOUT_MS))) };
  } catch {
    return unavailable(onError);
  }
}

/**
 * Read-only server status (L0). Every section is collected independently: a missing or failing
 * source is reported as unavailable with a reason, never invented. Nothing here can change state:
 * Docker is read through docker-socket-proxy (GET only, POST=0) and host hardware/SMART/backups
 * come exclusively from read-only atomic JSON files in `/var/lib/jarvis:ro`.
 */
@Injectable()
export class SystemStatusService {
  private cache: { at: number; value: Promise<SystemStatus> } | undefined;

  constructor(
    private readonly health: HealthService,
    private readonly router: LlmRouter,
    private readonly config: AppConfigService,
    @Inject(DOCKER_READ_CLIENT) private readonly docker: DockerReadClient | null,
    @Inject(HOST_READER) private readonly reader: HostReader,
    private readonly backups: BackupStatusService,
    private readonly telemetry: HardwareTelemetryService,
  ) {}

  /** Cached for a few seconds so dashboards and tools cannot hammer Docker or the database. */
  status(now = Date.now()): Promise<SystemStatus> {
    if (!this.cache || now - this.cache.at >= STATUS_CACHE_MS) {
      const value = this.collect(new Date(now));
      this.cache = { at: now, value };
      value.catch(() => (this.cache = undefined));
    }
    return this.cache.value;
  }

  /** Client-facing status for the caller's role. The cache holds the unredacted value. */
  async statusFor(role: UserRole, now = Date.now()): Promise<SystemStatusView> {
    const status = await this.status(now);
    return {
      ...status,
      backups: backupStatusForRole(status.backups, role),
      smart: smartStatusForRole(status.smart, role),
    };
  }

  private async collect(now: Date): Promise<SystemStatus> {
    const ollama = this.router.list().find((p): p is OllamaProvider => p instanceof OllamaProvider);
    const docker = this.docker;

    const [baseHost, fallbackDisks, database, containers, ollamaSection, backups, hardware, smart] = await Promise.all([
      section(() => readHostMetrics(this.reader), 'host metrics unavailable'),
      section(
        async () => ({ items: await Promise.all(this.config.systemDiskPaths.map((p) => readDiskUsage(p, this.reader))) }),
        'disk usage unavailable',
      ),
      section(async () => ({ state: (await this.health.readiness()).checks.database }), 'database check failed'),
      docker
        ? section(async (signal) => ({ items: await docker.listContainers(signal) }), 'docker-socket-proxy unreachable')
        : Promise.resolve(unavailable('DOCKER_PROXY_URL not configured (stack core, profile panel)')),
      ollama
        ? section(async (signal) => ({ loadedModels: await ollama.listRunning(signal) }), 'Ollama unreachable')
        : Promise.resolve(unavailable('Ollama provider not registered')),
      // Never throws: reports unavailable with a client-safe reason.
      this.backups.status(now),
      this.telemetry.hardware(now),
      this.telemetry.smart(now),
    ]);

    const host: Section<EnrichedHostMetrics> =
      baseHost.available && hardware.available
        ? {
            ...baseHost,
            cpu: {
              ...baseHost.cpu,
              usagePercent: hardware.host.cpuUsagePercent,
              temperatureC: hardware.temperatures.cpuC,
            },
            swap: hardware.host.swap,
          }
        : baseHost;

    // Prefer host-collected disks (covers /, /srv/appdata, /srv/fast, /srv/data, /srv/backup);
    // fall back to container statfs(SYSTEM_DISK_PATHS) when the host collector has not run.
    const disks: Section<{ items: EnrichedDiskUsage[] }> =
      hardware.available && hardware.disks.length > 0 ? { available: true, items: hardware.disks } : fallbackDisks;

    const gpu: GpuSnapshot = hardware.available ? hardware.gpu : unavailable(hardware.reason);
    const temperatures: Section<TemperaturesSnapshot> = hardware.available
      ? { available: true, ...hardware.temperatures }
      : unavailable(hardware.reason);

    const warnings = this.warnings({
      host,
      disks,
      database,
      containers,
      ollama: ollamaSection,
      gpu,
      temperatures,
      smart,
      backups,
      hardware,
    });
    return {
      status: warnings.length > 0 ? 'degraded' : 'ok',
      checkedAt: now.toISOString(),
      warnings,
      host,
      disks,
      database,
      containers,
      ollama: ollamaSection,
      gpu,
      temperatures,
      smart,
      backups,
    };
  }

  private warnings(
    s: Omit<SystemStatus, 'status' | 'checkedAt' | 'warnings'> & { hardware: HardwareStatus },
  ): string[] {
    const out: string[] = [];
    if (!s.database.available || s.database.state === 'down') out.push('Database is not reachable');
    if (s.disks.available) {
      for (const d of s.disks.items) {
        if (d.mounted === false) out.push(`Disk ${d.path} is not mounted`);
        else if (d.usedPercent >= DISK_WARNING_PERCENT) out.push(`Disk ${d.path} is ${d.usedPercent}% full`);
      }
    }
    if (s.host.available && s.host.api.usedPercentOfLimit !== null && s.host.api.usedPercentOfLimit >= API_MEMORY_WARNING_PERCENT) {
      out.push(`API uses ${s.host.api.usedPercentOfLimit}% of its memory limit`);
    }
    if (s.containers.available) {
      for (const c of s.containers.items) {
        if (c.health === 'unhealthy') out.push(`Container ${c.name} is unhealthy`);
        else if (c.project?.startsWith('jarvis-') && c.state !== 'running') out.push(`Container ${c.name} is ${c.state}`);
      }
    }
    if (!s.ollama.available) out.push('Ollama is not reachable');
    if (s.gpu.available && s.gpu.temperatureC !== null && s.gpu.temperatureC >= GPU_TEMP_WARNING_C) {
      out.push(`GPU temperature is ${s.gpu.temperatureC}°C`);
    }
    if (s.temperatures.available && s.temperatures.cpuC !== null && s.temperatures.cpuC >= CPU_TEMP_WARNING_C) {
      out.push(`CPU temperature is ${s.temperatures.cpuC}°C`);
    }
    if (s.smart.available) {
      for (const d of s.smart.disks) {
        if (d.health === 'failed') out.push(`Disk ${d.name} SMART health FAILED`);
        if ((d.pendingSectors ?? 0) > 0) out.push(`Disk ${d.name} has ${d.pendingSectors} pending SMART sector(s)`);
        if ((d.mediaErrors ?? 0) > 0) out.push(`Disk ${d.name} has ${d.mediaErrors} SMART media error(s)`);
        if ((d.reallocatedSectors ?? 0) >= SMART_REALLOCATED_WARNING_THRESHOLD) {
          out.push(`Disk ${d.name} has ${d.reallocatedSectors} reallocated SMART sectors`);
        }
        if (d.temperatureC !== null && d.temperatureC >= DISK_TEMP_WARNING_C) {
          out.push(`Disk ${d.name} temperature is ${d.temperatureC}°C`);
        }
      }
      if (s.smart.stale) out.push(`SMART disk status is stale (${Math.floor(s.smart.ageSeconds / 3600)} h old)`);
    }
    // Missing files are not warnings (dev machines, roles not applied yet); stale ones are.
    if (s.hardware.available && s.hardware.stale) {
      out.push(`Host hardware telemetry is stale (${s.hardware.ageSeconds} s old)`);
    }
    if (s.backups.available && s.backups.stale) out.push(`Last successful backup was ${Math.floor(s.backups.ageSeconds / 3600)} h ago`);
    return out;
  }
}

export const hostReaderProvider = { provide: HOST_READER, useValue: nodeHostReader };
