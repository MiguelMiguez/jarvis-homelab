import { Module, type OnModuleInit, forwardRef } from '@nestjs/common';
import { AIProviderModule } from '../ai/ai.module.js';
import { AutomationModule } from '../automation/automation.module.js';
import { GamingModule } from '../gaming/gaming.module.js';
import { IntegrationModule } from '../integrations/integration.module.js';
import { ProductivityModule } from '../productivity/productivity.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { SystemModule } from '../system/system.module.js';
import { DISCOVER_TOOLS, ToolsDiscoverTool } from './builtin/discover-tools.js';
import { SemanticToolRetriever } from './semantic-tool-retriever.service.js';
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
  AUTOMATION_TOOLS,
  AutomationCreateTool,
  AutomationDeleteTool,
  AutomationListTool,
  AutomationRunsTool,
  AutomationRunNowTool,
  AutomationToggleTool,
  AutomationUpdateTool,
} from './builtin/automation-tools.js';
import {
  GDRIVE_TOOLS,
  GdriveImportToKnowledgeTool,
  GdriveReadFileTool,
  GdriveSearchTool,
} from './builtin/gdrive-tools.js';
import {
  GIT_TOOLS,
  GitDiffSummaryTool,
  GitListReposTool,
  GitReadFileTool,
  GitRecentCommitsTool,
  GitRepoOverviewTool,
} from './builtin/git-tools.js';
import {
  GITHUB_TOOLS,
  GithubCommentIssueTool,
  GithubCreateIssueTool,
  GithubGetPullRequestTool,
  GithubListIssuesTool,
  GithubListReposTool,
  GithubListWorkflowRunsTool,
  GithubMergePullRequestTool,
  GithubPinnedReposTool,
  GithubUpdateIssueTool,
} from './builtin/github-tools.js';
import {
  HOMELAB_TOOLS,
  HomelabAdguardStatsTool,
  HomelabContainerLogsTool,
  HomelabEndpointsHealthTool,
  HomelabMetricsHistoryTool,
} from './builtin/homelab-tools.js';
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
  MediaCancelDownloadTool,
  MediaPlayOnTvTool,
  MediaRequestTool,
  MediaSearchTool,
  MediaStatusTool,
} from './builtin/media-tools.js';
import {
  NOTION_TOOLS,
  NotionAppendBlocksTool,
  NotionArchivePageTool,
  NotionCreatePageTool,
  NotionQueryDatabaseTool,
  NotionReadPageTool,
  NotionSearchTool,
  NotionUpdatePageTool,
} from './builtin/notion-tools.js';
import { NotifySendTool } from './builtin/notify-tools.js';
import {
  CurrentTimeTool,
  KnowledgeDeleteNoteTool,
  KnowledgeListTool,
  KnowledgeNavigateTool,
  KnowledgeReadTool,
  KnowledgeSaveNoteTool,
  KnowledgeSearchTool,
  MemoryForgetTool,
  MemoryRecallTool,
  MemoryRememberTool,
  MemoryUpdateTool,
  PERSONAL_TOOLS,
  ReminderCompleteTool,
  ReminderCreateTool,
  ReminderDeleteTool,
  ReminderListTool,
  ReminderUpdateTool,
} from './builtin/personal-tools.js';
import {
  PRODUCTIVITY_TOOLS,
  ProductivityAgendaTool,
  ProductivityCreateNoteTool,
  ProductivityCreateProjectTool,
  ProductivityCreateTaskTool,
  ProductivityDeleteNoteTool,
  ProductivityDeleteProjectTool,
  ProductivityDeleteTaskTool,
  ProductivityListNotesTool,
  ProductivityListProjectsTool,
  ProductivityListTasksTool,
  ProductivityUpdateNoteTool,
  ProductivityUpdateProjectTool,
  ProductivityUpdateTaskTool,
} from './builtin/productivity-tools.js';
import { ApiHealthTool, BUILTIN_TOOLS, HomelabStatusTool, ListAiProvidersTool, MyAiUsageTool } from './builtin/read-tools.js';
import {
  SPOTIFY_TOOLS,
  SpotifyControlTool,
  SpotifyDevicesTool,
  SpotifySearchTool,
  SpotifyStatusTool,
} from './builtin/spotify-tools.js';
import { VISION_TOOLS, VisionAnalyzeSnapshotTool } from './builtin/vision-tools.js';
import { WEB_TOOLS, WebFetchPageTool, WebSearchTool } from './builtin/web-tools.js';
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
  imports: [
    AIProviderModule,
    forwardRef(() => AutomationModule),
    SystemModule,
    ProfileModule,
    ProductivityModule,
    IntegrationModule,
    GamingModule,
  ],
  controllers: [ToolsController],
  providers: [
    ...BUILTIN_TOOLS,
    ...HOMELAB_TOOLS,
    ...PERSONAL_TOOLS,
    ...PRODUCTIVITY_TOOLS,
    ...AUTOMATION_TOOLS,
    ...HOME_TOOLS,
    ...MEDIA_TOOLS,
    ...SPOTIFY_TOOLS,
    ...GIT_TOOLS,
    ...GITHUB_TOOLS,
    ...NOTION_TOOLS,
    ...GDRIVE_TOOLS,
    ...ADMIN_TOOLS,
    ...VISION_TOOLS,
    ...WEB_TOOLS,
    ...DISCOVER_TOOLS,
    NotifySendTool,
    SemanticToolRetriever,
    {
      provide: TOOL_DEFINITIONS,
      inject: [
        ApiHealthTool,
        ListAiProvidersTool,
        MyAiUsageTool,
        HomelabStatusTool,
        HomelabContainerLogsTool,
        HomelabAdguardStatsTool,
        HomelabEndpointsHealthTool,
        HomelabMetricsHistoryTool,
        CurrentTimeTool,
        MemoryRecallTool,
        MemoryRememberTool,
        MemoryUpdateTool,
        MemoryForgetTool,
        KnowledgeNavigateTool,
        KnowledgeListTool,
        KnowledgeReadTool,
        KnowledgeSearchTool,
        KnowledgeSaveNoteTool,
        KnowledgeDeleteNoteTool,
        ReminderListTool,
        ReminderCreateTool,
        ReminderUpdateTool,
        ReminderCompleteTool,
        ReminderDeleteTool,
        ProductivityAgendaTool,
        ProductivityListProjectsTool,
        ProductivityCreateProjectTool,
        ProductivityUpdateProjectTool,
        ProductivityDeleteProjectTool,
        ProductivityListTasksTool,
        ProductivityCreateTaskTool,
        ProductivityUpdateTaskTool,
        ProductivityDeleteTaskTool,
        ProductivityListNotesTool,
        ProductivityCreateNoteTool,
        ProductivityUpdateNoteTool,
        ProductivityDeleteNoteTool,
        AutomationListTool,
        AutomationRunsTool,
        AutomationCreateTool,
        AutomationUpdateTool,
        AutomationToggleTool,
        AutomationRunNowTool,
        AutomationDeleteTool,
        HomeListEntitiesTool,
        HomeGetStateTool,
        HomeCallServiceTool,
        HomeCalendarEventsTool,
        HomeCalendarCreateEventTool,
        HomeRunScriptTool,
        MediaSearchTool,
        MediaRequestTool,
        MediaStatusTool,
        MediaCancelDownloadTool,
        MediaPlayOnTvTool,
        SpotifyStatusTool,
        SpotifyDevicesTool,
        SpotifySearchTool,
        SpotifyControlTool,
        NotionSearchTool,
        NotionReadPageTool,
        NotionQueryDatabaseTool,
        NotionCreatePageTool,
        NotionUpdatePageTool,
        NotionAppendBlocksTool,
        NotionArchivePageTool,
        GdriveSearchTool,
        GdriveReadFileTool,
        GdriveImportToKnowledgeTool,
        GitListReposTool,
        GitRepoOverviewTool,
        GitReadFileTool,
        GitRecentCommitsTool,
        GitDiffSummaryTool,
        GithubListReposTool,
        GithubPinnedReposTool,
        GithubListIssuesTool,
        GithubGetPullRequestTool,
        GithubListWorkflowRunsTool,
        GithubCreateIssueTool,
        GithubUpdateIssueTool,
        GithubCommentIssueTool,
        GithubMergePullRequestTool,
        HostRestartServiceTool,
        HostBackupRunTool,
        HostBackupCheckTool,
        HostAptListUpgradesTool,
        GamingStartTool,
        GamingStopTool,
        GamingStatusTool,
        VisionAnalyzeSnapshotTool,
        WebSearchTool,
        WebFetchPageTool,
        ToolsDiscoverTool,
        NotifySendTool,
      ],
      useFactory: (...tools: ToolDefinition[]): ToolDefinition[] => tools,
    },
    ToolRegistry,
    ToolsService,
  ],
  exports: [ToolsService, ToolRegistry, SemanticToolRetriever],
})
export class ToolsModule implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly retriever: SemanticToolRetriever,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    void this.retriever.warmUp(this.registry.availableTo('admin'));
  }
}
