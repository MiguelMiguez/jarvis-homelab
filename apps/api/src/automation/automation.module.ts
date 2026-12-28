import { Module, forwardRef } from '@nestjs/common';
import { AgentModule } from '../agents/agents.module.js';
import { AIProviderModule } from '../ai/ai.module.js';
import { GamingModule } from '../gaming/gaming.module.js';
import { IntegrationModule } from '../integrations/integration.module.js';
import { ProductivityModule } from '../productivity/productivity.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { SystemModule } from '../system/system.module.js';
import { ToolsModule } from '../tools/tools.module.js';
import { AutomationController } from './automation.controller.js';
import { AutomationService } from './automation.service.js';
import { AutomationWorkflowService } from './automation-workflow.service.js';
import { UserAutomationsService } from './user-automations.service.js';

@Module({
  imports: [
    AIProviderModule,
    IntegrationModule,
    SystemModule,
    GamingModule,
    ProductivityModule,
    ProfileModule,
    forwardRef(() => ToolsModule),
    forwardRef(() => AgentModule),
  ],
  controllers: [AutomationController],
  providers: [AutomationService, AutomationWorkflowService, UserAutomationsService],
  exports: [AutomationService, AutomationWorkflowService, UserAutomationsService],
})
export class AutomationModule {}
