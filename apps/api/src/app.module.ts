import { Module } from '@nestjs/common';
import { AIProviderModule } from './ai/ai.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ChatModule } from './chat/chat.module.js';
import { AppConfigModule } from './config/app-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { ProfileModule } from './profile/profile.module.js';
import { SystemModule } from './system/system.module.js';
import { ToolsModule } from './tools/tools.module.js';
import { ApprovalModule } from './approvals/approvals.module.js';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    AuditModule,
    AuthModule,
    AIProviderModule,
    ProfileModule,
    ChatModule,
    ToolsModule,
    ApprovalModule,
    SystemModule,
  ],
})
export class AppModule {}
