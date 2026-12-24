import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ContainerHealth } from '../integrations/docker/docker-read-client.js';
import { BackupStatusDto } from './backup-status.dto.js';
import {
  GpuSectionDto,
  HostSwapDto,
  SmartSectionDto,
  TemperaturesSectionDto,
} from './hardware-telemetry.dto.js';
import { SectionAvailabilityDto } from './section.dto.js';

// Mirrors SystemStatus (system-status.service.ts), HostMetrics/DiskUsage (host-metrics.ts),
// ContainerSummary (docker-read-client.ts) and RunningModel (ollama.provider.ts) exactly.
// Section fields other than `available`/`reason` are present only when `available` is true.

const CONTAINER_HEALTH: ContainerHealth[] = ['healthy', 'unhealthy', 'starting', 'none'];

export class HostCpuDto {
  @ApiProperty({ type: Number, example: 8, description: 'Logical CPUs' })
  cores: number;

  @ApiProperty({ type: String, example: 'AMD Ryzen 5 1500X Quad-Core Processor' })
  model: string;

  @ApiProperty({ type: [Number], minItems: 3, maxItems: 3, example: [0.4, 0.6, 0.5], description: '1, 5 and 15 min (1 decimal)' })
  loadAverage: [number, number, number];

  @ApiProperty({ type: Number, example: 0.1, description: '1 min load divided by cores' })
  loadPerCore1m: number;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 14.2, description: 'Host CPU utilization (%) from /proc/stat' })
  usagePercent?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 46.5, description: 'Primary CPU temperature (°C)' })
  temperatureC?: number | null;
}

export class HostMemoryDto {
  @ApiProperty({ type: Number }) totalBytes: number;
  @ApiProperty({ type: Number, description: '`MemAvailable` from /proc/meminfo' }) availableBytes: number;
  @ApiProperty({ type: Number, example: 41.3 }) usedPercent: number;
}

export class ApiProcessMemoryDto {
  @ApiProperty({ type: Number, description: 'RSS of the API process' })
  rssBytes: number;

  @ApiProperty({ type: Number, nullable: true, description: 'cgroup v2 memory.max; null = unlimited or unknown' })
  memoryLimitBytes: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'null when there is no limit' })
  usedPercentOfLimit: number | null;
}

export class HostSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ type: Number }) uptimeSeconds?: number;
  @ApiPropertyOptional({ type: HostCpuDto }) cpu?: HostCpuDto;
  @ApiPropertyOptional({ type: HostMemoryDto, description: 'Host memory (the container shares the kernel)' }) memory?: HostMemoryDto;
  @ApiPropertyOptional({ type: HostSwapDto, nullable: true, description: 'Host swap usage from /proc/meminfo' }) swap?: HostSwapDto | null;
  @ApiPropertyOptional({ type: ApiProcessMemoryDto, description: 'The API container against its own limit' }) api?: ApiProcessMemoryDto;
}

export class DiskUsageDto {
  @ApiProperty({ type: String, example: '/' }) path: string;
  @ApiPropertyOptional({ type: String, example: 'data' }) label?: string;
  @ApiPropertyOptional({ type: Boolean, example: true }) mounted?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true, example: 'ext4' }) fsType?: string | null;
  @ApiProperty({ type: Number }) totalBytes: number;
  @ApiProperty({ type: Number }) usedBytes: number;
  @ApiProperty({ type: Number, description: 'Available to unprivileged users (as df)' }) availableBytes: number;
  @ApiProperty({ type: Number, example: 52.4 }) usedPercent: number;
}

export class DisksSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ type: [DiskUsageDto], description: 'One per SYSTEM_DISK_PATHS entry' })
  items?: DiskUsageDto[];
}

export class DatabaseSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ enum: ['up', 'down'] })
  state?: 'up' | 'down';
}

export class ContainerSummaryDto {
  @ApiProperty({ type: String, example: 'jarvis-core-api-1' })
  name: string;

  @ApiProperty({ type: String, example: 'jarvis/api:0.1.0' })
  image: string;

  @ApiProperty({ type: String, example: 'running', description: 'Docker state: running, exited, restarting, paused, created, dead' })
  state: string;

  @ApiProperty({ enum: CONTAINER_HEALTH })
  health: ContainerHealth;

  @ApiProperty({ type: String, example: 'Up 3 hours (healthy)' })
  status: string;

  @ApiProperty({ type: String, nullable: true, example: 'jarvis-core', description: 'Compose project label' })
  project: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'api', description: 'Compose service label' })
  service: string | null;
}

export class ContainersSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ type: [ContainerSummaryDto], description: 'Via docker-socket-proxy (read-only)' })
  items?: ContainerSummaryDto[];
}

export class RunningModelDto {
  @ApiProperty({ type: String, example: 'qwen2.5:7b' })
  id: string;

  @ApiProperty({ type: Number }) sizeBytes: number;
  @ApiProperty({ type: Number }) vramBytes: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When Ollama unloads the model' })
  expiresAt: string | null;
}

export class OllamaSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ type: [RunningModelDto], description: 'Loaded models from Ollama /api/ps' })
  loadedModels?: RunningModelDto[];
}

export class SystemStatusDto {
  @ApiProperty({ enum: ['ok', 'degraded'] }) status: 'ok' | 'degraded';
  @ApiProperty({ type: String, format: 'date-time' }) checkedAt: string;
  @ApiProperty({ type: [String], example: ['Disk / is 93% full'] }) warnings: string[];
  @ApiProperty({ type: HostSectionDto }) host: HostSectionDto;
  @ApiProperty({ type: DisksSectionDto }) disks: DisksSectionDto;
  @ApiProperty({ type: DatabaseSectionDto }) database: DatabaseSectionDto;
  @ApiProperty({ type: ContainersSectionDto }) containers: ContainersSectionDto;
  @ApiProperty({ type: OllamaSectionDto }) ollama: OllamaSectionDto;
  @ApiProperty({ type: GpuSectionDto }) gpu: GpuSectionDto;
  @ApiProperty({ type: TemperaturesSectionDto }) temperatures: TemperaturesSectionDto;
  @ApiProperty({ type: SmartSectionDto }) smart: SmartSectionDto;
  @ApiProperty({ type: BackupStatusDto, description: 'Same as GET /system/backups' }) backups: BackupStatusDto;
}
