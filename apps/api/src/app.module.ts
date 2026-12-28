import { Module } from '@nestjs/common';
import { AgentModule } from './agents/agents.module.js';
import { AIProviderModule } from './ai/ai.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AutomationModule } from './automation/automation.module.js';
import { ChatModule } from './chat/chat.module.js';
import { AppConfigModule } from './config/app-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { MediaModule } from './media/media.module.js';
import { ProductivityModule } from './productivity/productivity.module.js';
import { ProfileModule } from './profile/profile.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { SystemModule } from './system/system.module.js';
import { ToolsModule } from './tools/tools.module.js';
import { ApprovalModule } from './approvals/approvals.module.js';
import { VisionModule } from './vision/vision.module.js';
import { VoiceModule } from './voice/voice.module.js';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    AuditModule,
    SettingsModule,
    AuthModule,
    AIProviderModule,
    ProfileModule,
    ProductivityModule,
    AgentModule,
    ChatModule,
    ToolsModule,
    ApprovalModule,
    SystemModule,
    VisionModule,
    VoiceModule,
    AutomationModule,
    MediaModule,
  ],
})
export class AppModule {}
