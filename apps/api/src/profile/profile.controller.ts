import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import {
  CreateMemoryDto,
  CreateMemoryResponseDto,
  CreateReminderDto,
  DeleteKnowledgeQueryDto,
  GetKnowledgeDocumentQueryDto,
  KnowledgeDocumentDetailDto,
  KnowledgeDocumentSummaryDto,
  KnowledgeGraphDto,
  KnowledgeHitDto,
  ListKnowledgeQueryDto,
  ListMemoriesQueryDto,
  ListRemindersQueryDto,
  MemoryDto,
  MemoryIdParamDto,
  MemorySearchHitDto,
  NavigateEntitiesResponseDto,
  ReminderDto,
  ReminderIdParamDto,
  SearchKnowledgeQueryDto,
  SearchMemoriesQueryDto,
  UpdateMemoryDto,
  UpdateProfileDto,
  UpdateReminderDto,
  UpsertKnowledgeDocumentDto,
  UserProfileDto,
} from './dto/profile.dto.js';
import { ProfileService } from './profile.service.js';

@ApiTags('profile')
@ApiAuth()
@Controller('profile')
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  @ApiOperation({ summary: 'Get the authenticated user profile (context, routines, preferences)' })
  @ApiOkResponse({ type: UserProfileDto })
  getProfile(@CurrentAuth() auth: AuthContext): Promise<UserProfileDto> {
    return this.profile.getProfile(auth.user);
  }

  @Put()
  @ApiOperation({ summary: 'Update the authenticated user profile' })
  @ApiOkResponse({ type: UserProfileDto })
  updateProfile(@CurrentAuth() auth: AuthContext, @Body() body: UpdateProfileDto): Promise<UserProfileDto> {
    return this.profile.updateProfile(auth.user, body);
  }

  @Get('memories/search')
  @ApiOperation({ summary: 'Hybrid search (FTS + optional pgvector) over personal memories' })
  @ApiOkResponse({ type: MemorySearchHitDto, isArray: true })
  searchMemories(
    @CurrentAuth() auth: AuthContext,
    @Query() query: SearchMemoriesQueryDto,
  ): Promise<MemorySearchHitDto[]> {
    return this.profile.searchMemoriesFromQuery(auth.user, query);
  }

  @Get('memories')
  @ApiOperation({ summary: 'List personal memories stored for the authenticated user' })
  @ApiOkResponse({ type: MemoryDto, isArray: true })
  listMemories(@CurrentAuth() auth: AuthContext, @Query() query: ListMemoriesQueryDto): Promise<MemoryDto[]> {
    return this.profile.listMemories(auth.user, query);
  }

  @Post('memories')
  @ApiOperation({ summary: 'Add a personal memory (with provenance and conflict detection)' })
  @ApiCreatedResponse({ type: CreateMemoryResponseDto })
  createMemory(@CurrentAuth() auth: AuthContext, @Body() body: CreateMemoryDto): Promise<CreateMemoryResponseDto> {
    return this.profile.createMemory(auth.user, body, 'user');
  }

  @Patch('memories/:id')
  @ApiOperation({ summary: 'Update a personal memory or mark it active/outdated' })
  @ApiOkResponse({ type: MemoryDto })
  @ApiNotFoundResponse()
  updateMemory(
    @CurrentAuth() auth: AuthContext,
    @Param() params: MemoryIdParamDto,
    @Body() body: UpdateMemoryDto,
  ): Promise<MemoryDto> {
    return this.profile.updateMemory(auth.user, params.id, body, 'user');
  }

  @Delete('memories/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a personal memory' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  deleteMemory(@CurrentAuth() auth: AuthContext, @Param() params: MemoryIdParamDto): Promise<void> {
    return this.profile.deleteMemory(auth.user, params.id);
  }

  @Get('knowledge/search')
  @ApiOperation({ summary: 'Hybrid search (FTS + optional pgvector) over personal knowledge base chunks' })
  @ApiOkResponse({ type: KnowledgeHitDto, isArray: true })
  searchKnowledge(
    @CurrentAuth() auth: AuthContext,
    @Query() query: SearchKnowledgeQueryDto,
  ): Promise<KnowledgeHitDto[]> {
    return this.profile.searchKnowledgeFromQuery(auth.user, query);
  }

  @Get('knowledge/document')
  @ApiOperation({ summary: 'Read the full reconstructed content of an indexed personal knowledge document' })
  @ApiOkResponse({ type: KnowledgeDocumentDetailDto })
  @ApiNotFoundResponse()
  getKnowledgeDocument(
    @CurrentAuth() auth: AuthContext,
    @Query() query: GetKnowledgeDocumentQueryDto,
  ): Promise<KnowledgeDocumentDetailDto> {
    return this.profile.getKnowledgeDocument(auth.user, query);
  }

  @Get('knowledge')
  @ApiOperation({ summary: 'List indexed knowledge base documents for the authenticated user' })
  @ApiOkResponse({ type: KnowledgeDocumentSummaryDto, isArray: true })
  listKnowledge(
    @CurrentAuth() auth: AuthContext,
    @Query() query: ListKnowledgeQueryDto,
  ): Promise<KnowledgeDocumentSummaryDto[]> {
    return this.profile.listKnowledgeDocuments(auth.user, query);
  }

  @Post('knowledge')
  @ApiOperation({ summary: 'Index or replace a personal knowledge document (notes, project docs)' })
  @ApiCreatedResponse({ type: KnowledgeDocumentSummaryDto })
  upsertKnowledge(
    @CurrentAuth() auth: AuthContext,
    @Body() body: UpsertKnowledgeDocumentDto,
  ): Promise<KnowledgeDocumentSummaryDto> {
    return this.profile.upsertKnowledgeDocument(auth.user, body, 'user');
  }

  @Delete('knowledge')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an indexed personal knowledge document' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  deleteKnowledge(@CurrentAuth() auth: AuthContext, @Query() query: DeleteKnowledgeQueryDto): Promise<void> {
    return this.profile.deleteKnowledgeDocument(auth.user, query, 'user');
  }

  @Get('reminders')
  @ApiOperation({ summary: 'List reminders for the authenticated user' })
  @ApiOkResponse({ type: ReminderDto, isArray: true })
  listReminders(@CurrentAuth() auth: AuthContext, @Query() query: ListRemindersQueryDto): Promise<ReminderDto[]> {
    return this.profile.listReminders(auth.user, query);
  }

  @Post('reminders')
  @ApiOperation({ summary: 'Create a reminder' })
  @ApiCreatedResponse({ type: ReminderDto })
  createReminder(@CurrentAuth() auth: AuthContext, @Body() body: CreateReminderDto): Promise<ReminderDto> {
    return this.profile.createReminder(auth.user, body);
  }

  @Patch('reminders/:id')
  @ApiOperation({ summary: 'Update or complete/cancel a reminder' })
  @ApiOkResponse({ type: ReminderDto })
  @ApiNotFoundResponse()
  updateReminder(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ReminderIdParamDto,
    @Body() body: UpdateReminderDto,
  ): Promise<ReminderDto> {
    return this.profile.updateReminder(auth.user, params.id, body);
  }

  @Delete('reminders/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a reminder' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  deleteReminder(@CurrentAuth() auth: AuthContext, @Param() params: ReminderIdParamDto): Promise<void> {
    return this.profile.deleteReminder(auth.user, params.id, 'user');
  }

  @Get('navigate')
  @ApiOperation({ summary: 'Search across all personal entities (notes, memories, knowledge, projects, tasks, reminders, automations, chats)' })
  @ApiOkResponse({ type: NavigateEntitiesResponseDto })
  navigate(
    @CurrentAuth() auth: AuthContext,
    @Query('q') q?: string,
  ): Promise<NavigateEntitiesResponseDto> {
    return this.profile.navigateAllEntities(auth.user, { query: q });
  }

  @Get('graph')
  @ApiOperation({ summary: 'Build the authenticated user knowledge graph / mind map (ADR-0028)' })
  @ApiOkResponse({ type: KnowledgeGraphDto })
  graph(@CurrentAuth() auth: AuthContext): Promise<KnowledgeGraphDto> {
    return this.profile.getKnowledgeGraph(auth.user);
  }
}
