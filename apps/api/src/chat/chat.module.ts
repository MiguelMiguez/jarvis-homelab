import { Module } from '@nestjs/common';
import { AgentModule } from '../agents/agents.module.js';
import { AIProviderModule } from '../ai/ai.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { ToolsModule } from '../tools/tools.module.js';
import { ChatGenerationRecovery } from './chat-generation-recovery.service.js';
import { ChatGenerationRegistry } from './chat-generation.registry.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';

@Module({
  imports: [AIProviderModule, ToolsModule, ProfileModule, AgentModule],
  controllers: [ChatController],
  providers: [ChatService, ChatGenerationRegistry, ChatGenerationRecovery],
  exports: [ChatService],
})
export class ChatModule {}
