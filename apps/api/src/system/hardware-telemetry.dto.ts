import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  HARDWARE_STALE_AFTER_SECONDS,
  SMART_STALE_AFTER_SECONDS,
  type SmartHealth,
  type SmartPowerMode,
  type SmartProtocol,
} from './hardware-telemetry.service.js';
import { SectionAvailabilityDto } from './section.dto.js';

const SMART_PROTOCOLS: SmartProtocol[] = ['nvme', 'sata', 'unknown'];
const SMART_POWER_MODES: SmartPowerMode[] = ['active', 'standby', 'unknown'];
const SMART_HEALTHS: SmartHealth[] = ['passed', 'failed', 'standby', 'unknown'];

export class HostSwapDto {
  @ApiProperty({ type: Number }) totalBytes: number;
  @ApiProperty({ type: Number }) usedBytes: number;
  @ApiProperty({ type: Number }) freeBytes: number;
  @ApiProperty({ type: Number, example: 2.1 }) usedPercent: number;
}

export class HardwareHostDto {
  @ApiProperty({ type: Number, nullable: true, example: 14.2, description: 'Host CPU utilization (%) sampled from /proc/stat' })
  cpuUsagePercent: number | null;

  @ApiProperty({ type: HostSwapDto, nullable: true })
  swap: HostSwapDto | null;
}

export class HostDiskSnapshotDto {
  @ApiProperty({ type: String, example: '/srv/data' }) path: string;
  @ApiProperty({ type: String, example: 'data' }) label: string;
  @ApiProperty({ type: Boolean }) mounted: boolean;
  @ApiProperty({ type: String, nullable: true, example: 'ext4' }) fsType: string | null;
  @ApiProperty({ type: Number }) totalBytes: number;
  @ApiProperty({ type: Number }) usedBytes: number;
  @ApiProperty({ type: Number }) availableBytes: number;
  @ApiProperty({ type: Number, example: 18.4 }) usedPercent: number;
}

export class GpuProcessDto {
  @ApiProperty({ type: Number, example: 2411 }) pid: number;
  @ApiProperty({ type: String, example: 'ollama' }) name: string;
  @ApiProperty({ type: Number, example: 5_900_000_000 }) usedVramBytes: number;
}

export class GpuSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ type: String, example: 'NVIDIA GeForce RTX 2060' }) name?: string;
  @ApiPropertyOptional({ type: String, example: '580.95.05' }) driverVersion?: string;
  @ApiPropertyOptional({ type: Number, nullable: true, example: 46 }) temperatureC?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, example: 12 }) utilizationPercent?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, example: 8 }) memoryUtilizationPercent?: number | null;
  @ApiPropertyOptional({ type: Number, example: 12_884_901_888 }) vramTotalBytes?: number;
  @ApiPropertyOptional({ type: Number, example: 6_186_598_400 }) vramUsedBytes?: number;
  @ApiPropertyOptional({ type: Number, example: 6_698_303_488 }) vramFreeBytes?: number;
  @ApiPropertyOptional({ type: Number, example: 48.0 }) vramUsedPercent?: number;
  @ApiPropertyOptional({ type: Number, nullable: true, example: 32.5 }) powerDrawWatts?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, example: 184.0 }) powerLimitWatts?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, example: 35 }) fanSpeedPercent?: number | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: 'P8' }) pstate?: string | null;
  @ApiPropertyOptional({ type: [GpuProcessDto] }) processes?: GpuProcessInfoDto[];
}

export type GpuProcessInfoDto = GpuProcessDto;

export class TemperatureSensorDto {
  @ApiProperty({ type: String, example: 'k10temp-pci-00c3' }) chip: string;
  @ApiProperty({ type: String, example: 'Tctl' }) label: string;
  @ApiProperty({ type: Number, example: 44.5 }) currentC: number;
  @ApiProperty({ type: Number, nullable: true, example: 70.0 }) highC: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 95.0 }) critC: number | null;
}

export class TemperaturesSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ type: Number, nullable: true, example: 44.5, description: 'Primary CPU temperature (°C)' })
  cpuC?: number | null;

  @ApiPropertyOptional({ type: [TemperatureSensorDto] })
  sensors?: TemperatureSensorDto[];
}

export class TemperaturesSnapshotDto {
  @ApiProperty({ type: Number, nullable: true, example: 44.5 }) cpuC: number | null;
  @ApiProperty({ type: [TemperatureSensorDto] }) sensors: TemperatureSensorDto[];
}

export class HardwareSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ type: String, format: 'date-time' }) collectedAt?: string;
  @ApiPropertyOptional({ type: Number, description: 'Seconds since collectedAt' }) ageSeconds?: number;
  @ApiPropertyOptional({
    type: Boolean,
    description: `true when collectedAt is older than ${HARDWARE_STALE_AFTER_SECONDS} s`,
  })
  stale?: boolean;
  @ApiPropertyOptional({ type: HardwareHostDto }) host?: HardwareHostDto;
  @ApiPropertyOptional({ type: [HostDiskSnapshotDto] }) disks?: HostDiskSnapshotDto[];
  @ApiPropertyOptional({ type: GpuSectionDto }) gpu?: GpuSectionDto;
  @ApiPropertyOptional({ type: TemperaturesSnapshotDto }) temperatures?: TemperaturesSnapshotDto;
}

export class SmartDiskStatusDto {
  @ApiProperty({ type: String, example: 'data' }) name: string;
  @ApiProperty({ type: String, example: 'JARVIS_DATA' }) label: string;
  @ApiProperty({ type: String, nullable: true, example: '/srv/data' }) mountPoint: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'ata-ST1000LM048-2E7172_ZDEDMHS5',
    description: '/dev/disk/by-id entry. Admin only: null for other roles',
  })
  byId: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'ST1000LM048-2E7172' }) model: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'ZDEDMHS5',
    description: 'Hardware serial number. Admin only: null for other roles',
  })
  serial: string | null;
  @ApiProperty({ enum: SMART_PROTOCOLS }) protocol: SmartProtocol;
  @ApiProperty({ enum: SMART_POWER_MODES }) powerMode: SmartPowerMode;
  @ApiProperty({ enum: SMART_HEALTHS }) health: SmartHealth;
  @ApiProperty({ type: Number, nullable: true, example: 34 }) temperatureC: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 4200 }) powerOnHours: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 3, description: 'NVMe percentage_used or SATA SSD wear (%)' })
  wearPercent: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 0 }) reallocatedSectors: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 0 }) pendingSectors: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 0 }) mediaErrors: number | null;
}

export class SmartSectionDto extends SectionAvailabilityDto {
  @ApiPropertyOptional({ type: String, format: 'date-time' }) collectedAt?: string;
  @ApiPropertyOptional({ type: Number, description: 'Seconds since collectedAt' }) ageSeconds?: number;
  @ApiPropertyOptional({
    type: Boolean,
    description: `true when collectedAt is older than ${SMART_STALE_AFTER_SECONDS} s`,
  })
  stale?: boolean;
  @ApiPropertyOptional({ type: [SmartDiskStatusDto] }) disks?: SmartDiskStatusDto[];
}

export class HardwareTelemetryDto {
  @ApiProperty({ type: String, format: 'date-time' }) checkedAt: string;
  @ApiProperty({ type: HardwareSectionDto }) hardware: HardwareSectionDto;
  @ApiProperty({ type: SmartSectionDto }) smart: SmartSectionDto;
}
