import { Injectable } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type ProjectStatusValue,
  type TaskPriorityValue,
  type TaskStatusValue,
} from '../../productivity/dto/productivity.dto.js';
import { ProductivityService } from '../../productivity/productivity.service.js';
import type { ToolContext, ToolDefinition, ToolParametersSchema } from '../tool.types.js';

const ROLES = ['admin', 'member'] as const;

export class AgendaArgs {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  days?: number;
}

@Injectable()
export class ProductivityAgendaTool implements ToolDefinition<AgendaArgs> {
  readonly id = 'productivity.agenda';
  readonly description =
    'Obtiene la agenda unificada del usuario: tareas vencidas, próximas/prioritarias, recordatorios pendientes y eventos de Google Calendar (HA).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      days: { type: 'integer', minimum: 1, maximum: 30, description: 'Días hacia adelante (por defecto 7).' },
    },
    additionalProperties: false,
  };
  readonly argsType = AgendaArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: AgendaArgs, ctx: ToolContext): Promise<unknown> {
    return this.productivity.getAgenda(ctx.user, args.days ?? 7);
  }
}

export class ListProjectsArgs {
  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: ProjectStatusValue;
}

@Injectable()
export class ProductivityListProjectsTool implements ToolDefinition<ListProjectsArgs> {
  readonly id = 'productivity.list_projects';
  readonly description = 'Lista los proyectos personales del usuario con cantidad de tareas abiertas y notas.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      status: { type: 'string', enum: [...PROJECT_STATUSES] },
    },
    additionalProperties: false,
  };
  readonly argsType = ListProjectsArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: ListProjectsArgs, ctx: ToolContext): Promise<unknown> {
    return this.productivity.listProjects(ctx.user, args);
  }
}

export class CreateProjectArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
}

@Injectable()
export class ProductivityCreateProjectTool implements ToolDefinition<CreateProjectArgs> {
  readonly id = 'productivity.create_project';
  readonly description = 'Crea un proyecto personal para agrupar tareas y notas.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 120 },
      description: { type: 'string', maxLength: 2000 },
    },
    required: ['name'],
    additionalProperties: false,
  };
  readonly argsType = CreateProjectArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: CreateProjectArgs, ctx: ToolContext): Promise<unknown> {
    return this.productivity.createProject(ctx.user, args, 'assistant');
  }
}

export class ListTasksArgs {
  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatusValue;

  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriorityValue;

  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}

@Injectable()
export class ProductivityListTasksTool implements ToolDefinition<ListTasksArgs> {
  readonly id = 'productivity.list_tasks';
  readonly description = 'Lista las tareas personales del usuario con filtros opcionales por estado, prioridad, proyecto o texto.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      status: { type: 'string', enum: [...TASK_STATUSES] },
      priority: { type: 'string', enum: [...TASK_PRIORITIES] },
      projectId: { type: 'string', format: 'uuid' },
      q: { type: 'string', maxLength: 120 },
    },
    additionalProperties: false,
  };
  readonly argsType = ListTasksArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: ListTasksArgs, ctx: ToolContext): Promise<unknown> {
    return this.productivity.listTasks(ctx.user, args);
  }
}

export class CreateTaskArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriorityValue;

  @IsOptional()
  @IsDateString()
  dueAt?: string;
}

@Injectable()
export class ProductivityCreateTaskTool implements ToolDefinition<CreateTaskArgs> {
  readonly id = 'productivity.create_task';
  readonly description = 'Crea una tarea personal (opcionalmente vinculada a un proyecto, con prioridad y vencimiento ISO 8601).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      notes: { type: 'string', maxLength: 2000 },
      projectId: { type: 'string', format: 'uuid' },
      priority: { type: 'string', enum: [...TASK_PRIORITIES] },
      dueAt: { type: 'string', description: 'Fecha/hora ISO 8601.' },
    },
    required: ['title'],
    additionalProperties: false,
  };
  readonly argsType = CreateTaskArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: CreateTaskArgs, ctx: ToolContext): Promise<unknown> {
    return this.productivity.createTask(ctx.user, args, 'assistant');
  }
}

export class UpdateTaskArgs {
  @IsUUID()
  id!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatusValue;

  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriorityValue;

  @IsOptional()
  @IsDateString()
  dueAt?: string;

  @IsOptional()
  @IsUUID()
  projectId?: string;
}

@Injectable()
export class ProductivityUpdateTaskTool implements ToolDefinition<UpdateTaskArgs> {
  readonly id = 'productivity.update_task';
  readonly description = 'Actualiza una tarea personal existente (ej. marcarla como done, cambiar prioridad, fecha o proyecto).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      status: { type: 'string', enum: [...TASK_STATUSES] },
      priority: { type: 'string', enum: [...TASK_PRIORITIES] },
      dueAt: { type: 'string', description: 'Fecha/hora ISO 8601.' },
      projectId: { type: 'string', format: 'uuid' },
    },
    required: ['id'],
    additionalProperties: false,
  };
  readonly argsType = UpdateTaskArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: UpdateTaskArgs, ctx: ToolContext): Promise<unknown> {
    const { id, ...dto } = args;
    return this.productivity.updateTask(ctx.user, id, dto, 'assistant');
  }
}

export class ListNotesArgs {
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  tag?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}

@Injectable()
export class ProductivityListNotesTool implements ToolDefinition<ListNotesArgs> {
  readonly id = 'productivity.list_notes';
  readonly description = 'Lista las notas personales del usuario filtrando opcionalmente por proyecto, etiqueta o texto.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      projectId: { type: 'string', format: 'uuid' },
      tag: { type: 'string', maxLength: 32 },
      q: { type: 'string', maxLength: 120 },
    },
    additionalProperties: false,
  };
  readonly argsType = ListNotesArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: ListNotesArgs, ctx: ToolContext): Promise<unknown> {
    return this.productivity.listNotes(ctx.user, args);
  }
}

export class CreateNoteArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(32_000)
  content!: string;

  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  tags?: string[];

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;
}

@Injectable()
export class ProductivityCreateNoteTool implements ToolDefinition<CreateNoteArgs> {
  readonly id = 'productivity.create_note';
  readonly description = 'Guarda una nota personal (Markdown) y la indexa automáticamente en el RAG local.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      content: { type: 'string', minLength: 1, maxLength: 32000 },
      projectId: { type: 'string', format: 'uuid' },
      tags: { type: 'array', items: { type: 'string', maxLength: 32 }, maxItems: 10 },
      pinned: { type: 'boolean' },
    },
    required: ['title', 'content'],
    additionalProperties: false,
  };
  readonly argsType = CreateNoteArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: CreateNoteArgs, ctx: ToolContext): Promise<unknown> {
    return this.productivity.createNote(ctx.user, args, 'assistant');
  }
}

export class UpdateProjectArgs {
  @IsUUID()
  id!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: ProjectStatusValue;
}

@Injectable()
export class ProductivityUpdateProjectTool implements ToolDefinition<UpdateProjectArgs> {
  readonly id = 'productivity.update_project';
  readonly description = 'Actualiza un proyecto personal por su ID (usá productivity.list_projects o knowledge.navigate antes).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', minLength: 1, maxLength: 120 },
      description: { type: 'string', maxLength: 2000 },
      status: { type: 'string', enum: [...PROJECT_STATUSES] },
    },
    required: ['id'],
    additionalProperties: false,
  };
  readonly argsType = UpdateProjectArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: UpdateProjectArgs, ctx: ToolContext): Promise<unknown> {
    const { id, ...dto } = args;
    return this.productivity.updateProject(ctx.user, id, dto, 'assistant');
  }
}

export class EntityIdArgs {
  @IsUUID()
  id!: string;
}

@Injectable()
export class ProductivityDeleteProjectTool implements ToolDefinition<EntityIdArgs> {
  readonly id = 'productivity.delete_project';
  readonly description = 'Elimina un proyecto personal por su ID (usá productivity.list_projects o knowledge.navigate antes).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: { id: { type: 'string', format: 'uuid' } },
    required: ['id'],
    additionalProperties: false,
  };
  readonly argsType = EntityIdArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: EntityIdArgs, ctx: ToolContext): Promise<unknown> {
    await this.productivity.deleteProject(ctx.user, args.id, 'assistant');
    return { deleted: true, id: args.id };
  }
}

@Injectable()
export class ProductivityDeleteTaskTool implements ToolDefinition<EntityIdArgs> {
  readonly id = 'productivity.delete_task';
  readonly description = 'Elimina una tarea personal por su ID (usá productivity.list_tasks o knowledge.navigate antes).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: { id: { type: 'string', format: 'uuid' } },
    required: ['id'],
    additionalProperties: false,
  };
  readonly argsType = EntityIdArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: EntityIdArgs, ctx: ToolContext): Promise<unknown> {
    await this.productivity.deleteTask(ctx.user, args.id, 'assistant');
    return { deleted: true, id: args.id };
  }
}

export class UpdateNoteArgs {
  @IsUUID()
  id!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(32_000)
  content?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  tags?: string[];

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;
}

@Injectable()
export class ProductivityUpdateNoteTool implements ToolDefinition<UpdateNoteArgs> {
  readonly id = 'productivity.update_note';
  readonly description = 'Edita una nota personal existente por su ID (usá productivity.list_notes o knowledge.navigate antes) y la reindexa en RAG.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      content: { type: 'string', minLength: 1, maxLength: 32000 },
      tags: { type: 'array', items: { type: 'string', maxLength: 32 }, maxItems: 10 },
      pinned: { type: 'boolean' },
    },
    required: ['id'],
    additionalProperties: false,
  };
  readonly argsType = UpdateNoteArgs;

  constructor(private readonly productivity: ProductivityService) {}

  execute(args: UpdateNoteArgs, ctx: ToolContext): Promise<unknown> {
    const { id, ...dto } = args;
    return this.productivity.updateNote(ctx.user, id, dto, 'assistant');
  }
}

@Injectable()
export class ProductivityDeleteNoteTool implements ToolDefinition<EntityIdArgs> {
  readonly id = 'productivity.delete_note';
  readonly description = 'Elimina una nota personal por su ID (usá productivity.list_notes o knowledge.navigate antes; nunca le pidas el ID al usuario) y la quita del RAG local.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: { id: { type: 'string', format: 'uuid' } },
    required: ['id'],
    additionalProperties: false,
  };
  readonly argsType = EntityIdArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: EntityIdArgs, ctx: ToolContext): Promise<unknown> {
    await this.productivity.deleteNote(ctx.user, args.id, 'assistant');
    return { deleted: true, id: args.id };
  }
}

export const PRODUCTIVITY_TOOLS = [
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
];
