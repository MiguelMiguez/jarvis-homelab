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
import { HealthService } from './health.service.js';
import { nodeHostReader, readDiskUsage, readHostMetrics, type DiskUsage, type HostMetrics, type HostReader } from './host-metrics.js';

export const HOST_READER = Symbol('HOST_READER');
export const STATUS_CACHE_MS = 5_000;
export const DISK_WARNING_PERCENT = 90;
export const API_MEMORY_WARNING_PERCENT = 90;
const SECTION_TIMEOUT_MS = 4_000;

export type Section<T> = ({ available: true } & T) | { available: false; reason: string };

export interface SystemStatus {
  status: 'ok' | 'degraded';
  checkedAt: string;
  warnings: string[];
  host: Section<HostMetrics>;
  disks: Section<{ items: DiskUsage[] }>;
  database: Section<{ state: 'up' | 'down' }>;
  containers: Section<{ items: ContainerSummary[] }>;
  ollama: Section<{ loadedModels: RunningModel[] }>;
  gpu: Section<Record<string, never>>;
  backups: BackupStatus;
}

/** Client-facing status: backups redacted for the caller's role (see backupStatusForRole). */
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
 * Docker is read through docker-socket-proxy (GET only, POST=0) and there is no host access.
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
  ) {}

  /** Cached for a few seconds so dashboards and tools cannot hammer Docker or the database. */
  status(now = Date.now()): Promise<SystemStatus> {
    if (!this.cache || now - this.cache.at >= STATUS_CACHE_MS) {
      const value = this.collect();
      this.cache = { at: now, value };
      value.catch(() => (this.cache = undefined));
    }
    return this.cache.value;
  }

  /** Client-facing status for the caller's role. The cache holds the unredacted value. */
  async statusFor(role: UserRole, now = Date.now()): Promise<SystemStatusView> {
    const status = await this.status(now);
    return { ...status, backups: backupStatusForRole(status.backups, role) };
  }

  private async collect(): Promise<SystemStatus> {
    const ollama = this.router.list().find((p): p is OllamaProvider => p instanceof OllamaProvider);
    const docker = this.docker;

    const [host, disks, database, containers, ollamaSection, backups] = await Promise.all([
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
      this.backups.status(),
    ]);

    const warnings = this.warnings({ host, disks, database, containers, ollama: ollamaSection, backups });
    return {
      status: warnings.length > 0 ? 'degraded' : 'ok',
      checkedAt: new Date().toISOString(),
      warnings,
      host,
      disks,
      database,
      containers,
      ollama: ollamaSection,
      gpu: unavailable('nvidia-smi is not reachable from the API container (host agent, Phase 8)'),
      backups,
    };
  }

  private warnings(s: Omit<SystemStatus, 'status' | 'checkedAt' | 'warnings' | 'gpu'>): string[] {
    const out: string[] = [];
    if (!s.database.available || s.database.state === 'down') out.push('Database is not reachable');
    if (s.disks.available) {
      for (const d of s.disks.items) {
        if (d.usedPercent >= DISK_WARNING_PERCENT) out.push(`Disk ${d.path} is ${d.usedPercent}% full`);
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
    // A missing file is not a warning (dev machines, backup role not applied yet); a stale one is.
    if (s.backups.available && s.backups.stale) out.push(`Last successful backup was ${Math.floor(s.backups.ageSeconds / 3600)} h ago`);
    return out;
  }
}

export const hostReaderProvider = { provide: HOST_READER, useValue: nodeHostReader };
