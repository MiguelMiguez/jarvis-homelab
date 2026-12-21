import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseFilters } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth, RequireRecentAuth, Roles } from '../auth/auth.decorators.js';
import { ToolExceptionFilter } from '../tools/tool-error.js';
import { ApprovalsService } from './approvals.service.js';
import {
  ApprovalDetailDto,
  ApprovalDto,
  ApprovalIdParamDto,
  ApproveDto,
  ApproveResultDto,
  ListApprovalsQueryDto,
  RejectDto,
} from './dto/approvals.dto.js';

@ApiTags('approvals')
@ApiAuth()
@Roles('admin')
@UseFilters(ToolExceptionFilter)
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @ApiOperation({ summary: 'Approvals by status (default: pending), newest first' })
  @ApiOkResponse({ type: [ApprovalDto] })
  list(@Query() query: ListApprovalsQueryDto): Promise<ApprovalDto[]> {
    return this.approvals.list(query.status);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Approval detail, with the signed confirmation while pending' })
  @ApiOkResponse({ type: ApprovalDetailDto })
  @ApiNotFoundResponse()
  get(@Param() params: ApprovalIdParamDto): Promise<ApprovalDetailDto> {
    return this.approvals.get(params.id);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @RequireRecentAuth()
  @ApiOperation({
    summary: 'Approve and execute an L2 tool invocation',
    description: 'Requires re-authentication in the last 5 minutes and the confirmation from GET /approvals/:id.',
  })
  @ApiOkResponse({ type: ApproveResultDto })
  @ApiForbiddenResponse({ description: 'reauthentication_required or invalid_confirmation' })
  @ApiConflictResponse({ description: 'approval_not_pending' })
  @ApiGoneResponse({ description: 'approval_expired' })
  approve(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ApprovalIdParamDto,
    @Body() body: ApproveDto,
  ): Promise<ApproveResultDto> {
    return this.approvals.approve(params.id, body, auth.user);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject an L2 tool invocation (nothing is executed)' })
  @ApiOkResponse({ type: ApprovalDto })
  @ApiConflictResponse({ description: 'approval_not_pending' })
  @ApiGoneResponse({ description: 'approval_expired' })
  reject(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ApprovalIdParamDto,
    @Body() body: RejectDto,
  ): Promise<ApprovalDto> {
    return this.approvals.reject(params.id, body, auth.user);
  }
}
