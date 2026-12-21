import { Module } from '@nestjs/common';
import { AIProviderModule } from '../ai/ai.module.js';
import { SystemModule } from '../system/system.module.js';
import { ApiHealthTool, BUILTIN_TOOLS, HomelabStatusTool, ListAiProvidersTool, MyAiUsageTool } from './builtin/read-tools.js';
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
  imports: [AIProviderModule, SystemModule],
  controllers: [ToolsController],
  providers: [
    ...BUILTIN_TOOLS,
    {
      provide: TOOL_DEFINITIONS,
      inject: [ApiHealthTool, ListAiProvidersTool, MyAiUsageTool, HomelabStatusTool],
      useFactory: (...tools: ToolDefinition[]): ToolDefinition[] => tools,
    },
    ToolRegistry,
    ToolsService,
  ],
  exports: [ToolsService, ToolRegistry],
})
export class ToolsModule {}
