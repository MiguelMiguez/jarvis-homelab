import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import { BackupStatusDto } from './backup-status.dto.js';
import { BackupStatusService } from './backup-status.service.js';
import { HardwareTelemetryDto } from './hardware-telemetry.dto.js';
import { HardwareTelemetryService } from './hardware-telemetry.service.js';
import { SystemStatusDto } from './system-status.dto.js';
import { SystemStatusService } from './system-status.service.js';

@ApiTags('system')
@ApiAuth()
@Controller('system')
export class SystemController {
  constructor(
    private readonly system: SystemStatusService,
    private readonly backups: BackupStatusService,
    private readonly telemetry: HardwareTelemetryService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Read-only server status: host, disks, SMART, GPU, temperatures, database, containers, Ollama, backups (L0)' })
  @ApiOkResponse({ type: SystemStatusDto })
  status(@CurrentAuth() auth: AuthContext): Promise<SystemStatusDto> {
    return this.system.statusFor(auth.user.role);
  }

  @Get('hardware')
  @ApiOperation({ summary: 'Read-only host hardware & SMART telemetry: CPU/swap, all disks, GPU/VRAM/processes, temperatures, SMART (L0)' })
  @ApiOkResponse({ type: HardwareTelemetryDto })
  hardware(@CurrentAuth() auth: AuthContext): Promise<HardwareTelemetryDto> {
    return this.telemetry.viewFor(auth.user.role);
  }

  @Get('backups')
  @ApiOperation({ summary: 'Last successful host backup (restic), from the status file written by the host (L0)' })
  @ApiOkResponse({ type: BackupStatusDto })
  backupStatus(@CurrentAuth() auth: AuthContext): Promise<BackupStatusDto> {
    return this.backups.statusFor(auth.user.role);
  }
}
