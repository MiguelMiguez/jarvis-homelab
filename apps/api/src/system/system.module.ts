import { Module } from '@nestjs/common';
import { AIProviderModule } from '../ai/ai.module.js';
import { IntegrationModule } from '../integrations/integration.module.js';
import { BackupStatusService, backupFileReaderProvider } from './backup-status.service.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';
import { SystemStatusService, hostReaderProvider } from './system-status.service.js';
import { SystemController } from './system.controller.js';

/** SystemModule: health checks and read-only server status. No write operations exist here. */
@Module({
  imports: [AIProviderModule, IntegrationModule],
  controllers: [HealthController, SystemController],
  providers: [HealthService, SystemStatusService, hostReaderProvider, BackupStatusService, backupFileReaderProvider],
  exports: [HealthService, SystemStatusService, BackupStatusService],
})
export class SystemModule {}
