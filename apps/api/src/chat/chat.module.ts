import { Module } from '@nestjs/common';
import { AIProviderModule } from '../ai/ai.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { ToolsModule } from '../tools/tools.module.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';

@Module({
  imports: [AIProviderModule, ToolsModule, ProfileModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
