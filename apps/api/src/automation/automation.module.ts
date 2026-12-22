import { Module } from '@nestjs/common';
import { IntegrationModule } from '../integrations/integration.module.js';
import { SystemModule } from '../system/system.module.js';
import { AutomationService } from './automation.service.js';

@Module({
  imports: [IntegrationModule, SystemModule],
  providers: [AutomationService],
  exports: [AutomationService],
})
export class AutomationModule {}
