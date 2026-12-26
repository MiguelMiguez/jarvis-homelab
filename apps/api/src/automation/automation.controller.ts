import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import {
  AutomationDto,
  AutomationIdParamDto,
  AutomationRunDto,
  CreateAutomationDto,
  UpdateAutomationDto,
} from './dto/automation.dto.js';
import { UserAutomationsService } from './user-automations.service.js';

@ApiTags('automations')
@ApiAuth()
@Controller('automations')
export class AutomationController {
  constructor(private readonly automations: UserAutomationsService) {}

  @Get()
  @ApiOperation({ summary: 'List current user configurable automations (L0/L1 safe catalog)' })
  @ApiOkResponse({ type: [AutomationDto] })
  list(@CurrentAuth() auth: AuthContext): Promise<AutomationDto[]> {
    return this.automations.list(auth.user);
  }

  @Post()
  @ApiOkResponse({ type: AutomationDto })
  create(@CurrentAuth() auth: AuthContext, @Body() body: CreateAutomationDto): Promise<AutomationDto> {
    return this.automations.create(auth.user, body);
  }

  @Patch(':id')
  @ApiOkResponse({ type: AutomationDto })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param() params: AutomationIdParamDto,
    @Body() body: UpdateAutomationDto,
  ): Promise<AutomationDto> {
    return this.automations.update(auth.user, params.id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(@CurrentAuth() auth: AuthContext, @Param() params: AutomationIdParamDto): Promise<void> {
    return this.automations.remove(auth.user, params.id);
  }

  @Post(':id/run')
  @ApiOperation({ summary: 'Execute a user automation immediately (manual trigger)' })
  @ApiOkResponse({ type: AutomationRunDto })
  run(@CurrentAuth() auth: AuthContext, @Param() params: AutomationIdParamDto): Promise<AutomationRunDto> {
    return this.automations.runById(auth.user, params.id, 'manual');
  }

  @Get(':id/runs')
  @ApiOperation({ summary: 'Recent execution history for a user automation' })
  @ApiOkResponse({ type: [AutomationRunDto] })
  runs(@CurrentAuth() auth: AuthContext, @Param() params: AutomationIdParamDto): Promise<AutomationRunDto[]> {
    return this.automations.listRuns(auth.user, params.id);
  }
}
