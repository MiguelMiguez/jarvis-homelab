import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiAuth } from '../auth/auth.decorators.js';
import { SystemStatusDto } from './system-status.dto.js';
import { SystemStatusService } from './system-status.service.js';

@ApiTags('system')
@ApiAuth()
@Controller('system')
export class SystemController {
  constructor(private readonly system: SystemStatusService) {}

  @Get('status')
  @ApiOperation({ summary: 'Read-only server status: host, disks, database, containers, Ollama, GPU (L0)' })
  @ApiOkResponse({ type: SystemStatusDto })
  status(): Promise<SystemStatusDto> {
    return this.system.status();
  }
}
