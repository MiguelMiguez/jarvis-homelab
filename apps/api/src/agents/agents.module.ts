import { Module } from '@nestjs/common';
import { ToolsModule } from '../tools/tools.module.js';
import { AGENT_PROFILES, AgentRegistry } from './agent-registry.js';
import { AgentsController } from './agents.controller.js';

@Module({
  imports: [ToolsModule],
  controllers: [AgentsController],
  providers: [
    {
      provide: AgentRegistry,
      useFactory: () => new AgentRegistry(AGENT_PROFILES),
    },
  ],
  exports: [AgentRegistry],
})
export class AgentModule {}
