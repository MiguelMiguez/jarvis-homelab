import { Module } from '@nestjs/common';
import { SemanticToolRetriever } from '../tools/semantic-tool-retriever.service.js';
import { ToolsModule } from '../tools/tools.module.js';
import { AGENT_PROFILES, AgentRegistry } from './agent-registry.js';
import { AgentsController } from './agents.controller.js';

@Module({
  imports: [ToolsModule],
  controllers: [AgentsController],
  providers: [
    {
      provide: AgentRegistry,
      inject: [SemanticToolRetriever],
      useFactory: (retriever: SemanticToolRetriever) => new AgentRegistry(AGENT_PROFILES, retriever),
    },
  ],
  exports: [AgentRegistry],
})
export class AgentModule {}
