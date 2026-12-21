import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Res, UseFilters } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import {
  InvocationIdParamDto,
  InvokeResultDto,
  InvokeToolDto,
  ListInvocationsQueryDto,
  ToolDto,
  ToolIdParamDto,
  ToolInvocationDto,
  ToolInvocationPageDto,
} from './dto/tools.dto.js';
import { ToolExceptionFilter } from './tool-error.js';
import { ToolRegistry } from './tool-registry.js';
import { ToolsService } from './tools.service.js';

@ApiTags('tools')
@ApiAuth()
@UseFilters(ToolExceptionFilter)
@Controller('tools')
export class ToolsController {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly tools: ToolsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Tools available to the current role' })
  @ApiOkResponse({ type: [ToolDto] })
  list(@CurrentAuth() auth: AuthContext): ToolDto[] {
    return this.registry.availableTo(auth.user.role).map((t) => ({
      id: t.id,
      description: t.description,
      category: t.category,
      riskLevel: t.riskLevel,
      requiredRoles: [...t.requiredRoles],
      parameters: { ...t.parameters },
    }));
  }

  @Get('invocations')
  @ApiOperation({ summary: 'Own tool invocations, newest first (admin: all=true for everyone)' })
  @ApiOkResponse({ type: ToolInvocationPageDto })
  async invocations(
    @CurrentAuth() auth: AuthContext,
    @Query() query: ListInvocationsQueryDto,
  ): Promise<ToolInvocationPageDto> {
    const page = await this.tools.listInvocations(auth.user, query);
    return { items: page.items.map((i) => ToolInvocationDto.from(i)), nextCursor: page.nextCursor };
  }

  @Get('invocations/:id')
  @ApiOperation({ summary: 'One invocation (own, or any for admin)' })
  @ApiOkResponse({ type: ToolInvocationDto })
  @ApiNotFoundResponse()
  async invocation(@CurrentAuth() auth: AuthContext, @Param() params: InvocationIdParamDto): Promise<ToolInvocationDto> {
    return ToolInvocationDto.from(await this.tools.getInvocation(auth.user, params.id));
  }

  @Post(':id/invoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Invoke a tool from the allowlist',
    description: 'L0/L1 run immediately (200). L2 are never executed here: they are stored as pending_approval (202).',
  })
  @ApiOkResponse({ type: InvokeResultDto })
  @ApiAcceptedResponse({ type: InvokeResultDto, description: 'L2: waiting for approval' })
  @ApiBadRequestResponse({ description: 'invalid_arguments' })
  @ApiForbiddenResponse({ description: 'Role not allowed' })
  @ApiNotFoundResponse({ description: 'tool_not_found' })
  async invoke(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ToolIdParamDto,
    @Body() body: InvokeToolDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<InvokeResultDto> {
    const result = await this.tools.invoke({
      toolId: params.id,
      rawArguments: body.arguments,
      user: auth.user,
      source: 'user',
    });
    if (result.status === 'pending_approval') res.status(HttpStatus.ACCEPTED);
    return result;
  }
}
