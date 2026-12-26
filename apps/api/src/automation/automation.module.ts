import { Module } from '@nestjs/common';
import { GamingModule } from '../gaming/gaming.module.js';
import { IntegrationModule } from '../integrations/integration.module.js';
import { ProductivityModule } from '../productivity/productivity.module.js';
import { SystemModule } from '../system/system.module.js';
import { AutomationController } from './automation.controller.js';
import { AutomationService } from './automation.service.js';
import { UserAutomationsService } from './user-automations.service.js';

@Module({
  imports: [IntegrationModule, SystemModule, GamingModule, ProductivityModule],
  controllers: [AutomationController],
  providers: [AutomationService, UserAutomationsService],
  exports: [AutomationService, UserAutomationsService],
})
export class AutomationModule {}
