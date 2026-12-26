import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import { ToolRegistry } from '../tools/tool-registry.js';
import { AgentRegistry } from './agent-registry.js';
import { AgentInfoDto } from './dto/agent.dto.js';

@ApiTags('agents')
@ApiAuth()
@Controller('agents')
export class AgentsController {
  constructor(
    private readonly agents: AgentRegistry,
    private readonly tools: ToolRegistry,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List sequential specialist agents and their permitted tools for the caller role' })
  @ApiOkResponse({ type: [AgentInfoDto] })
  list(@CurrentAuth() auth: AuthContext): AgentInfoDto[] {
    const roleTools = this.tools.availableTo(auth.user.role);
    return this.agents.list().map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.description,
      maxSteps: agent.maxSteps,
      toolIds: this.agents.filterTools(agent, roleTools).map((t) => t.id),
    }));
  }
}
