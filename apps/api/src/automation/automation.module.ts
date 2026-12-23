import { Module } from '@nestjs/common';
import { GamingModule } from '../gaming/gaming.module.js';
import { IntegrationModule } from '../integrations/integration.module.js';
import { SystemModule } from '../system/system.module.js';
import { AutomationService } from './automation.service.js';

@Module({
  imports: [IntegrationModule, SystemModule, GamingModule],
  providers: [AutomationService],
  exports: [AutomationService],
})
export class AutomationModule {}
