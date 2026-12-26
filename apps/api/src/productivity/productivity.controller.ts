import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import {
  AgendaDto,
  AgendaQueryDto,
  CreateNoteDto,
  CreateProjectDto,
  CreateTaskDto,
  ListNotesQueryDto,
  ListProjectsQueryDto,
  ListTasksQueryDto,
  NoteDto,
  ProductivityIdParamDto,
  ProjectDto,
  TaskDto,
  UpdateNoteDto,
  UpdateProjectDto,
  UpdateTaskDto,
} from './dto/productivity.dto.js';
import { ProductivityService } from './productivity.service.js';

@ApiTags('productivity')
@ApiAuth()
@Controller('productivity')
export class ProductivityController {
  constructor(private readonly productivity: ProductivityService) {}

  @Get('agenda')
  @ApiOperation({ summary: 'Unified agenda merging overdue/upcoming tasks, reminders, and HA calendars' })
  @ApiOkResponse({ type: AgendaDto })
  agenda(@CurrentAuth() auth: AuthContext, @Query() query: AgendaQueryDto): Promise<AgendaDto> {
    return this.productivity.getAgenda(auth.user, query.days ?? 7);
  }

  // --- Projects ---

  @Get('projects')
  @ApiOkResponse({ type: [ProjectDto] })
  listProjects(@CurrentAuth() auth: AuthContext, @Query() query: ListProjectsQueryDto): Promise<ProjectDto[]> {
    return this.productivity.listProjects(auth.user, query);
  }

  @Post('projects')
  @ApiOkResponse({ type: ProjectDto })
  createProject(@CurrentAuth() auth: AuthContext, @Body() body: CreateProjectDto): Promise<ProjectDto> {
    return this.productivity.createProject(auth.user, body);
  }

  @Patch('projects/:id')
  @ApiOkResponse({ type: ProjectDto })
  updateProject(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ProductivityIdParamDto,
    @Body() body: UpdateProjectDto,
  ): Promise<ProjectDto> {
    return this.productivity.updateProject(auth.user, params.id, body);
  }

  @Delete('projects/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  deleteProject(@CurrentAuth() auth: AuthContext, @Param() params: ProductivityIdParamDto): Promise<void> {
    return this.productivity.deleteProject(auth.user, params.id);
  }

  // --- Tasks ---

  @Get('tasks')
  @ApiOkResponse({ type: [TaskDto] })
  listTasks(@CurrentAuth() auth: AuthContext, @Query() query: ListTasksQueryDto): Promise<TaskDto[]> {
    return this.productivity.listTasks(auth.user, query);
  }

  @Post('tasks')
  @ApiOkResponse({ type: TaskDto })
  createTask(@CurrentAuth() auth: AuthContext, @Body() body: CreateTaskDto): Promise<TaskDto> {
    return this.productivity.createTask(auth.user, body);
  }

  @Patch('tasks/:id')
  @ApiOkResponse({ type: TaskDto })
  updateTask(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ProductivityIdParamDto,
    @Body() body: UpdateTaskDto,
  ): Promise<TaskDto> {
    return this.productivity.updateTask(auth.user, params.id, body);
  }

  @Delete('tasks/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  deleteTask(@CurrentAuth() auth: AuthContext, @Param() params: ProductivityIdParamDto): Promise<void> {
    return this.productivity.deleteTask(auth.user, params.id);
  }

  // --- Notes ---

  @Get('notes')
  @ApiOkResponse({ type: [NoteDto] })
  listNotes(@CurrentAuth() auth: AuthContext, @Query() query: ListNotesQueryDto): Promise<NoteDto[]> {
    return this.productivity.listNotes(auth.user, query);
  }

  @Post('notes')
  @ApiOkResponse({ type: NoteDto })
  createNote(@CurrentAuth() auth: AuthContext, @Body() body: CreateNoteDto): Promise<NoteDto> {
    return this.productivity.createNote(auth.user, body);
  }

  @Patch('notes/:id')
  @ApiOkResponse({ type: NoteDto })
  updateNote(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ProductivityIdParamDto,
    @Body() body: UpdateNoteDto,
  ): Promise<NoteDto> {
    return this.productivity.updateNote(auth.user, params.id, body);
  }

  @Delete('notes/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  deleteNote(@CurrentAuth() auth: AuthContext, @Param() params: ProductivityIdParamDto): Promise<void> {
    return this.productivity.deleteNote(auth.user, params.id);
  }
}
