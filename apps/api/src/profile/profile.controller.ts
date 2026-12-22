import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import {
  CreateMemoryDto,
  CreateReminderDto,
  ListMemoriesQueryDto,
  ListRemindersQueryDto,
  MemoryDto,
  MemoryIdParamDto,
  ReminderDto,
  ReminderIdParamDto,
  UpdateProfileDto,
  UpdateReminderDto,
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

  @Get('memories')
  @ApiOperation({ summary: 'List personal memories stored for the authenticated user' })
  @ApiOkResponse({ type: MemoryDto, isArray: true })
  listMemories(@CurrentAuth() auth: AuthContext, @Query() query: ListMemoriesQueryDto): Promise<MemoryDto[]> {
    return this.profile.listMemories(auth.user, query);
  }

  @Post('memories')
  @ApiOperation({ summary: 'Add a personal memory' })
  @ApiCreatedResponse({ type: MemoryDto })
  createMemory(@CurrentAuth() auth: AuthContext, @Body() body: CreateMemoryDto): Promise<MemoryDto> {
    return this.profile.createMemory(auth.user, body, 'user');
  }

  @Delete('memories/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a personal memory' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  deleteMemory(@CurrentAuth() auth: AuthContext, @Param() params: MemoryIdParamDto): Promise<void> {
    return this.profile.deleteMemory(auth.user, params.id);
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
}
