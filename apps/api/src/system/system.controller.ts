import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import { BackupStatusDto } from './backup-status.dto.js';
import { BackupStatusService } from './backup-status.service.js';
import { SystemStatusDto } from './system-status.dto.js';
import { SystemStatusService } from './system-status.service.js';

@ApiTags('system')
@ApiAuth()
@Controller('system')
export class SystemController {
  constructor(
    private readonly system: SystemStatusService,
    private readonly backups: BackupStatusService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Read-only server status: host, disks, database, containers, Ollama, GPU, backups (L0)' })
  @ApiOkResponse({ type: SystemStatusDto })
  status(@CurrentAuth() auth: AuthContext): Promise<SystemStatusDto> {
    return this.system.statusFor(auth.user.role);
  }

  @Get('backups')
  @ApiOperation({ summary: 'Last successful host backup (restic), from the status file written by the host (L0)' })
  @ApiOkResponse({ type: BackupStatusDto })
  backupStatus(@CurrentAuth() auth: AuthContext): Promise<BackupStatusDto> {
    return this.backups.statusFor(auth.user.role);
  }
}
