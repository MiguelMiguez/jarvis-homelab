import { Injectable, Optional } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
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
import { DEFAULT_TIMEZONE, normalizeReminderDueAt } from '../../profile/locale.js';
import { ProfileService } from '../../profile/profile.service.js';
import { ToolError } from '../tool-error.js';
import type { ToolContext, ToolDefinition, ToolParametersSchema } from '../tool.types.js';
import { isUuid, normalizeLookup, resolveUniqueEntity } from './entity-match.js';

const ROLES = ['admin', 'member'] as const;

const IGNORED_PROJECT_PLACEHOLDERS = new Set(['ninguno', 'ninguna', 'none', 'sin proyecto', 'null', 'n a', 'na']);

const PRIORITY_ALIASES: Readonly<Record<string, TaskPriorityValue>> = {
  low: 'low',
  baja: 'low',
  medium: 'medium',
  media: 'medium',
  normal: 'medium',
  high: 'high',
  alta: 'high',
  urgent: 'urgent',
  urgente: 'urgent',
};

function normalizeOptionalString({ value }: { value: unknown }): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeOptionalDueAt({ value }: { value: unknown }): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2})?)$/.test(trimmed) ? trimmed.replace(' ', 'T') : trimmed;
}

function normalizeTaskPriority({ value }: { value: unknown }): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') return value;
  const key = normalizeLookup(value);
  if (!key) return undefined;
  return PRIORITY_ALIASES[key] ?? value.trim().toLowerCase();
}

async function resolveProjectId(
  productivity: ProductivityService,
  user: ToolContext['user'],
  projectId?: string,
  projectName?: string,
): Promise<string | undefined> {
  const raw = projectId?.trim() || projectName?.trim();
  if (!raw) return undefined;
  if (IGNORED_PROJECT_PLACEHOLDERS.has(normalizeLookup(raw))) return undefined;
  if (isUuid(raw)) return raw;
  const projects = await productivity.listProjects(user);
  return resolveUniqueEntity(projects, raw, {
    label: 'proyecto',
    getId: (p) => p.id,
    getNames: (p) => [p.name, p.slug],
  }).id;
}

async function resolveTaskId(
  productivity: ProductivityService,
  user: ToolContext['user'],
  id?: string,
  currentTitle?: string,
): Promise<string> {
  const raw = id?.trim() || currentTitle?.trim();
  if (!raw) throw new ToolError('invalid_arguments', 'Indicá id o currentTitle de la tarea.');
  if (isUuid(raw)) return raw;
  const tasks = await productivity.listTasks(user);
  return resolveUniqueEntity(tasks, raw, {
    label: 'tarea',
    getId: (t) => t.id,
    getNames: (t) => [t.title],
  }).id;
}

async function resolveNoteId(
  productivity: ProductivityService,
  user: ToolContext['user'],
  id?: string,
  currentTitle?: string,
): Promise<string> {
  const raw = id?.trim() || currentTitle?.trim();
  if (!raw) throw new ToolError('invalid_arguments', 'Indicá id o currentTitle de la nota.');
  if (isUuid(raw)) return raw;
  const notes = await productivity.listNotes(user);
  return resolveUniqueEntity(notes, raw, {
    label: 'nota',
    getId: (n) => n.id,
    getNames: (n) => [n.title],
  }).id;
}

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

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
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
      q: { type: 'string', maxLength: 120, description: 'Filtro opcional por nombre, slug o descripción.' },
    },
    additionalProperties: false,
  };
  readonly argsType = ListProjectsArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: ListProjectsArgs, ctx: ToolContext): Promise<unknown> {
    const projects = await this.productivity.listProjects(ctx.user, { status: args.status });
    const q = args.q?.trim();
    if (!q) return projects;
    const needle = normalizeLookup(q);
    return projects.filter((p) => {
      const hay = `${normalizeLookup(p.name)} ${normalizeLookup(p.slug)} ${normalizeLookup(p.description)}`;
      return hay.includes(needle);
    });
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

  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: ProjectStatusValue;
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
      status: { type: 'string', enum: [...PROJECT_STATUSES], description: 'Estado inicial (por defecto active).' },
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
  @IsString()
  @MaxLength(120)
  projectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  projectName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}

@Injectable()
export class ProductivityListTasksTool implements ToolDefinition<ListTasksArgs> {
  readonly id = 'productivity.list_tasks';
  readonly description =
    'Lista las tareas personales del usuario con filtros opcionales por estado, prioridad, proyecto (UUID o nombre) o texto.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      status: { type: 'string', enum: [...TASK_STATUSES] },
      priority: { type: 'string', enum: [...TASK_PRIORITIES] },
      projectId: { type: 'string', maxLength: 120, description: 'UUID o nombre del proyecto.' },
      projectName: { type: 'string', maxLength: 120, description: 'Nombre del proyecto (resolución aproximada).' },
      q: { type: 'string', maxLength: 120 },
    },
    additionalProperties: false,
  };
  readonly argsType = ListTasksArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: ListTasksArgs, ctx: ToolContext): Promise<unknown> {
    const projectId = await resolveProjectId(this.productivity, ctx.user, args.projectId, args.projectName);
    return this.productivity.listTasks(ctx.user, {
      status: args.status,
      priority: args.priority,
      projectId,
      q: args.q,
    });
  }
}

export class CreateTaskArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @Transform(normalizeOptionalString)
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @Transform(normalizeOptionalString)
  @IsString()
  @MaxLength(120)
  projectId?: string;

  @IsOptional()
  @Transform(normalizeOptionalString)
  @IsString()
  @MaxLength(120)
  projectName?: string;

  @IsOptional()
  @Transform(normalizeTaskPriority)
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriorityValue;

  @IsOptional()
  @Transform(normalizeOptionalDueAt)
  @IsISO8601()
  dueAt?: string;
}

@Injectable()
export class ProductivityCreateTaskTool implements ToolDefinition<CreateTaskArgs> {
  readonly id = 'productivity.create_task';
  readonly description =
    'Crea o agrega una tarea personal o pendiente (opcional: projectId/projectName, prioridad low/medium/high/urgent y dueAt ISO 8601). Omití proyecto si el usuario no indicó ninguno.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      notes: { type: 'string', maxLength: 2000 },
      projectId: { type: 'string', maxLength: 120, description: 'UUID o nombre del proyecto (opcional).' },
      projectName: { type: 'string', maxLength: 120, description: 'Nombre aproximado del proyecto (opcional).' },
      priority: { type: 'string', enum: [...TASK_PRIORITIES] },
      dueAt: {
        type: 'string',
        description: 'Fecha/hora ISO 8601 (ej. 2026-12-31T10:00:00-03:00 o 2026-12-31 10:00). Sin offset usa la zona horaria local.',
      },
    },
    required: ['title'],
    additionalProperties: false,
  };
  readonly argsType = CreateTaskArgs;

  constructor(
    private readonly productivity: ProductivityService,
    @Optional() private readonly profile?: ProfileService,
  ) {}

  async execute(args: CreateTaskArgs, ctx: ToolContext): Promise<unknown> {
    const projectId = await resolveProjectId(this.productivity, ctx.user, args.projectId, args.projectName);
    let dueAt = args.dueAt;
    if (dueAt) {
      const profile = this.profile ? await this.profile.getProfile(ctx.user) : undefined;
      dueAt = normalizeReminderDueAt(dueAt, profile?.timezone ?? DEFAULT_TIMEZONE);
    }
    return this.productivity.createTask(
      ctx.user,
      {
        title: args.title,
        notes: args.notes,
        projectId,
        priority: args.priority,
        dueAt,
      },
      'assistant',
    );
  }
}

export class UpdateTaskArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  id?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  currentTitle?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @Transform(normalizeOptionalString)
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatusValue;

  @IsOptional()
  @Transform(normalizeTaskPriority)
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriorityValue;

  @IsOptional()
  @Transform(normalizeOptionalDueAt)
  @IsISO8601()
  dueAt?: string;

  @IsOptional()
  @Transform(normalizeOptionalString)
  @IsString()
  @MaxLength(120)
  projectId?: string;

  @IsOptional()
  @Transform(normalizeOptionalString)
  @IsString()
  @MaxLength(120)
  projectName?: string;
}

@Injectable()
export class ProductivityUpdateTaskTool implements ToolDefinition<UpdateTaskArgs> {
  readonly id = 'productivity.update_task';
  readonly description =
    'Actualiza una tarea personal existente por UUID o currentTitle (título, notas, estado, prioridad, fecha o proyecto por UUID/nombre).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 200, description: 'UUID o título actual de la tarea.' },
      currentTitle: { type: 'string', minLength: 1, maxLength: 200, description: 'Título actual de la tarea.' },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      notes: { type: 'string', maxLength: 2000, description: 'Descripción o notas de la tarea.' },
      status: { type: 'string', enum: [...TASK_STATUSES] },
      priority: { type: 'string', enum: [...TASK_PRIORITIES] },
      dueAt: {
        type: 'string',
        description: 'Fecha/hora ISO 8601 (si no trae offset usa la zona horaria local del usuario).',
      },
      projectId: { type: 'string', maxLength: 120, description: 'UUID o nombre del proyecto.' },
      projectName: { type: 'string', maxLength: 120, description: 'Nombre aproximado del proyecto.' },
    },
    additionalProperties: false,
  };
  readonly argsType = UpdateTaskArgs;

  constructor(
    private readonly productivity: ProductivityService,
    @Optional() private readonly profile?: ProfileService,
  ) {}

  async execute(args: UpdateTaskArgs, ctx: ToolContext): Promise<unknown> {
    const id = await resolveTaskId(this.productivity, ctx.user, args.id, args.currentTitle);
    const projectId = await resolveProjectId(this.productivity, ctx.user, args.projectId, args.projectName);
    const dto: Record<string, unknown> = {};
    if (args.title !== undefined) dto.title = args.title;
    if (args.notes !== undefined) dto.notes = args.notes;
    if (args.status !== undefined) dto.status = args.status;
    if (args.priority !== undefined) dto.priority = args.priority;
    if (args.dueAt !== undefined) {
      const profile = this.profile ? await this.profile.getProfile(ctx.user) : undefined;
      dto.dueAt = normalizeReminderDueAt(args.dueAt, profile?.timezone ?? DEFAULT_TIMEZONE);
    }
    if (projectId !== undefined) dto.projectId = projectId;
    if (Object.keys(dto).length === 0) {
      throw new ToolError('invalid_arguments', 'Indicá al menos un campo a actualizar en la tarea.');
    }
    return this.productivity.updateTask(ctx.user, id, dto, 'assistant');
  }
}

export class ListNotesArgs {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  projectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  projectName?: string;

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
  readonly description =
    'Lista las notas personales del usuario filtrando opcionalmente por proyecto (UUID o nombre), etiqueta o texto.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      projectId: { type: 'string', maxLength: 120, description: 'UUID o nombre del proyecto.' },
      projectName: { type: 'string', maxLength: 120, description: 'Nombre del proyecto.' },
      tag: { type: 'string', maxLength: 32 },
      q: { type: 'string', maxLength: 120 },
    },
    additionalProperties: false,
  };
  readonly argsType = ListNotesArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: ListNotesArgs, ctx: ToolContext): Promise<unknown> {
    const projectId = await resolveProjectId(this.productivity, ctx.user, args.projectId, args.projectName);
    return this.productivity.listNotes(ctx.user, {
      projectId,
      tag: args.tag,
      q: args.q,
    });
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
  @IsString()
  @MaxLength(120)
  projectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  projectName?: string;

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
  readonly description =
    'Guarda una nota personal (Markdown), opcionalmente asociada a un proyecto (UUID o projectName), y la indexa en el RAG local.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      content: { type: 'string', minLength: 1, maxLength: 32000 },
      projectId: { type: 'string', maxLength: 120, description: 'UUID o nombre del proyecto.' },
      projectName: { type: 'string', maxLength: 120, description: 'Nombre aproximado del proyecto.' },
      tags: { type: 'array', items: { type: 'string', maxLength: 32 }, maxItems: 10 },
      pinned: { type: 'boolean' },
    },
    required: ['title', 'content'],
    additionalProperties: false,
  };
  readonly argsType = CreateNoteArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: CreateNoteArgs, ctx: ToolContext): Promise<unknown> {
    const projectId = await resolveProjectId(this.productivity, ctx.user, args.projectId, args.projectName);
    return this.productivity.createNote(
      ctx.user,
      {
        title: args.title,
        content: args.content,
        projectId,
        tags: args.tags,
        pinned: args.pinned,
      },
      'assistant',
    );
  }
}

export class UpdateProjectArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  id?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  currentName?: string;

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
  readonly description = 'Actualiza un proyecto personal por su UUID o currentName.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 120, description: 'UUID o nombre actual del proyecto.' },
      currentName: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre actual del proyecto.' },
      name: { type: 'string', minLength: 1, maxLength: 120 },
      description: { type: 'string', maxLength: 2000 },
      status: { type: 'string', enum: [...PROJECT_STATUSES] },
    },
    additionalProperties: false,
  };
  readonly argsType = UpdateProjectArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: UpdateProjectArgs, ctx: ToolContext): Promise<unknown> {
    const id = await resolveProjectId(this.productivity, ctx.user, args.id, args.currentName);
    if (!id) throw new ToolError('invalid_arguments', 'Indicá id o currentName del proyecto.');
    const dto: { name?: string; description?: string; status?: ProjectStatusValue } = {};
    if (args.name !== undefined) dto.name = args.name;
    if (args.description !== undefined) dto.description = args.description;
    if (args.status !== undefined) dto.status = args.status;
    if (Object.keys(dto).length === 0) {
      throw new ToolError('invalid_arguments', 'Indicá al menos un campo a actualizar en el proyecto.');
    }
    return this.productivity.updateProject(ctx.user, id, dto, 'assistant');
  }
}

export class ProjectTargetArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  id?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;
}

export class EntityTargetArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  id?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;
}

@Injectable()
export class ProductivityDeleteProjectTool implements ToolDefinition<ProjectTargetArgs> {
  readonly id = 'productivity.delete_project';
  readonly description = 'Elimina un proyecto personal por su UUID o nombre.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 120, description: 'UUID o nombre del proyecto.' },
      name: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre del proyecto si no tenés UUID.' },
    },
    additionalProperties: false,
  };
  readonly argsType = ProjectTargetArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: ProjectTargetArgs, ctx: ToolContext): Promise<unknown> {
    const id = await resolveProjectId(this.productivity, ctx.user, args.id, args.name);
    if (!id) throw new ToolError('invalid_arguments', 'Indicá id o name del proyecto a eliminar.');
    await this.productivity.deleteProject(ctx.user, id, 'assistant');
    return { deleted: true, id };
  }
}

@Injectable()
export class ProductivityDeleteTaskTool implements ToolDefinition<EntityTargetArgs> {
  readonly id = 'productivity.delete_task';
  readonly description = 'Elimina una tarea personal por su UUID o título.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 200, description: 'UUID o título de la tarea.' },
      title: { type: 'string', minLength: 1, maxLength: 200, description: 'Título de la tarea si no tenés UUID.' },
    },
    additionalProperties: false,
  };
  readonly argsType = EntityTargetArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: EntityTargetArgs, ctx: ToolContext): Promise<unknown> {
    const id = await resolveTaskId(this.productivity, ctx.user, args.id, args.title);
    await this.productivity.deleteTask(ctx.user, id, 'assistant');
    return { deleted: true, id };
  }
}

export class UpdateNoteArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  id?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  currentTitle?: string;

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
  @IsString()
  @MaxLength(120)
  projectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  projectName?: string;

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
  readonly description =
    'Edita una nota personal existente por UUID o currentTitle (título, contenido, proyecto, etiquetas o pinned) y la reindexa en RAG.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 200, description: 'UUID o título actual de la nota.' },
      currentTitle: { type: 'string', minLength: 1, maxLength: 200, description: 'Título actual de la nota.' },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      content: { type: 'string', minLength: 1, maxLength: 32000 },
      projectId: { type: 'string', maxLength: 120, description: 'UUID o nombre del proyecto.' },
      projectName: { type: 'string', maxLength: 120, description: 'Nombre aproximado del proyecto.' },
      tags: { type: 'array', items: { type: 'string', maxLength: 32 }, maxItems: 10 },
      pinned: { type: 'boolean' },
    },
    additionalProperties: false,
  };
  readonly argsType = UpdateNoteArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: UpdateNoteArgs, ctx: ToolContext): Promise<unknown> {
    const id = await resolveNoteId(this.productivity, ctx.user, args.id, args.currentTitle);
    const projectId = await resolveProjectId(this.productivity, ctx.user, args.projectId, args.projectName);
    const dto: Record<string, unknown> = {};
    if (args.title !== undefined) dto.title = args.title;
    if (args.content !== undefined) dto.content = args.content;
    if (projectId !== undefined) dto.projectId = projectId;
    if (args.tags !== undefined) dto.tags = args.tags;
    if (args.pinned !== undefined) dto.pinned = args.pinned;
    if (Object.keys(dto).length === 0) {
      throw new ToolError('invalid_arguments', 'Indicá al menos un campo a actualizar en la nota.');
    }
    return this.productivity.updateNote(ctx.user, id, dto, 'assistant');
  }
}

@Injectable()
export class ProductivityDeleteNoteTool implements ToolDefinition<EntityTargetArgs> {
  readonly id = 'productivity.delete_note';
  readonly description = 'Elimina una nota personal por UUID o título y la quita del RAG local.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 200, description: 'UUID o título de la nota.' },
      title: { type: 'string', minLength: 1, maxLength: 200, description: 'Título de la nota si no tenés UUID.' },
    },
    additionalProperties: false,
  };
  readonly argsType = EntityTargetArgs;

  constructor(private readonly productivity: ProductivityService) {}

  async execute(args: EntityTargetArgs, ctx: ToolContext): Promise<unknown> {
    const id = await resolveNoteId(this.productivity, ctx.user, args.id, args.title);
    await this.productivity.deleteNote(ctx.user, id, 'assistant');
    return { deleted: true, id };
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
