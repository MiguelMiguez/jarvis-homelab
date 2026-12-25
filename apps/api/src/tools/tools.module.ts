import { Module } from '@nestjs/common';
import { AIProviderModule } from '../ai/ai.module.js';
import { GamingModule } from '../gaming/gaming.module.js';
import { IntegrationModule } from '../integrations/integration.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { SystemModule } from '../system/system.module.js';
import {
  ADMIN_TOOLS,
  GamingStartTool,
  GamingStatusTool,
  GamingStopTool,
  HostAptListUpgradesTool,
  HostBackupCheckTool,
  HostBackupRunTool,
  HostRestartServiceTool,
} from './builtin/admin-tools.js';
import {
  HOME_TOOLS,
  HomeCalendarCreateEventTool,
  HomeCalendarEventsTool,
  HomeCallServiceTool,
  HomeGetStateTool,
  HomeListEntitiesTool,
  HomeRunScriptTool,
} from './builtin/home-tools.js';
import {
  MEDIA_TOOLS,
  MediaPlayOnTvTool,
  MediaRequestTool,
  MediaSearchTool,
  MediaStatusTool,
} from './builtin/media-tools.js';
import { NotifySendTool } from './builtin/notify-tools.js';
import {
  CurrentTimeTool,
  MemoryForgetTool,
  MemoryRecallTool,
  MemoryRememberTool,
  PERSONAL_TOOLS,
  ReminderCompleteTool,
  ReminderCreateTool,
  ReminderListTool,
} from './builtin/personal-tools.js';
import { ApiHealthTool, BUILTIN_TOOLS, HomelabStatusTool, ListAiProvidersTool, MyAiUsageTool } from './builtin/read-tools.js';
import { WebSearchTool } from './builtin/web-tools.js';
import { ToolRegistry } from './tool-registry.js';
import { TOOL_DEFINITIONS, type ToolDefinition } from './tool.types.js';
import { ToolsController } from './tools.controller.js';
import { ToolsService } from './tools.service.js';

/**
 * ToolsModule: static allowlist of typed tools. Adding a tool = adding a class here (code review),
 * never a runtime registration. Host-level actions (Phase 8) go through the host agent's own
 * catalog, never through a shell or the Docker socket.
 */
@Module({
  imports: [AIProviderModule, SystemModule, ProfileModule, IntegrationModule, GamingModule],
  controllers: [ToolsController],
  providers: [
    ...BUILTIN_TOOLS,
    ...PERSONAL_TOOLS,
    ...HOME_TOOLS,
    ...MEDIA_TOOLS,
    ...ADMIN_TOOLS,
    WebSearchTool,
    NotifySendTool,
    {
      provide: TOOL_DEFINITIONS,
      inject: [
        ApiHealthTool,
        ListAiProvidersTool,
        MyAiUsageTool,
        HomelabStatusTool,
        CurrentTimeTool,
        MemoryRecallTool,
        MemoryRememberTool,
        MemoryForgetTool,
        ReminderListTool,
        ReminderCreateTool,
        ReminderCompleteTool,
        HomeListEntitiesTool,
        HomeGetStateTool,
        HomeCallServiceTool,
        HomeCalendarEventsTool,
        HomeCalendarCreateEventTool,
        HomeRunScriptTool,
        MediaSearchTool,
        MediaRequestTool,
        MediaStatusTool,
        MediaPlayOnTvTool,
        HostRestartServiceTool,
        HostBackupRunTool,
        HostBackupCheckTool,
        HostAptListUpgradesTool,
        GamingStartTool,
        GamingStopTool,
        GamingStatusTool,
        WebSearchTool,
        NotifySendTool,
      ],
      useFactory: (...tools: ToolDefinition[]): ToolDefinition[] => tools,
    },
    ToolRegistry,
    ToolsService,
  ],
  exports: [ToolsService, ToolRegistry],
})
export class ToolsModule {}
