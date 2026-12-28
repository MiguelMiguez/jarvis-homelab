import { Injectable } from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { MemoryCategory, MemoryKind, MemoryStatus, ReminderStatus } from '../../generated/prisma/client.js';
import {
  MEMORY_CATEGORIES,
  MEMORY_KINDS,
  MEMORY_STATUSES,
  REMINDER_STATUSES,
} from '../../profile/dto/profile.dto.js';
import { formatLocalDateTime } from '../../profile/locale.js';
import { ProfileService, type ChangeOrigin } from '../../profile/profile.service.js';
import {
  NO_PARAMETERS,
  NoArguments,
  type ToolContext,
  type ToolDefinition,
  type ToolParametersSchema,
} from '../tool.types.js';

/** Max items a list tool returns (keeps results well under MAX_TOOL_RESULT_BYTES and the model context). */
export const LIST_TOOL_MAX_LIMIT = 50;
export const LIST_TOOL_DEFAULT_LIMIT = 20;

const LIMIT_PARAMETER = {
  type: 'integer',
  minimum: 1,
  maximum: LIST_TOOL_MAX_LIMIT,
  default: LIST_TOOL_DEFAULT_LIMIT,
  description: `Cantidad máxima de resultados (1-${LIST_TOOL_MAX_LIMIT}, por defecto ${LIST_TOOL_DEFAULT_LIMIT}).`,
};

/** Changes requested through the UI/API are the user's; anything else (the model) is the assistant's. */
function originOf(context: ToolContext): ChangeOrigin {
  return context.source === 'user' ? 'user' : 'assistant';
}

/** Fetches one extra row to tell whether the list was cut. */
async function limited<T>(limit: number | undefined, fetch: (take: number) => Promise<T[]>) {
  const take = limit ?? LIST_TOOL_DEFAULT_LIMIT;
  const rows = await fetch(take + 1);
  return { items: rows.slice(0, take), truncated: rows.length > take };
}

/** L0: current date and time in the user's configured timezone. */
@Injectable()
export class CurrentTimeTool implements ToolDefinition<NoArguments> {
  readonly id = 'system.current_time';
  readonly description = 'Fecha y hora actual en la zona horaria del usuario y en UTC.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly profile: ProfileService) {}

  async execute(_args: NoArguments, context: ToolContext) {
    const profile = await this.profile.getProfile(context.user);
    const now = new Date();
    const local = formatLocalDateTime(now, profile.locale, profile.timezone, {
      dateStyle: 'full',
      timeStyle: 'medium',
    });
    return {
      isoUtc: now.toISOString(),
      timezone: profile.timezone,
      localFormatted: local,
    };
  }
}

export class MemoryRecallArgs {
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @IsOptional()
  @IsIn(MEMORY_KINDS)
  kind?: MemoryKind;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;

  @IsOptional()
  @IsBoolean()
  includeOutdated?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LIST_TOOL_MAX_LIMIT)
  limit?: number;
}

/** L0: hybrid search or list of the current user's personal memories. */
@Injectable()
export class MemoryRecallTool implements ToolDefinition<MemoryRecallArgs> {
  readonly id = 'memory.recall';
  readonly description =
    'Busca (búsqueda híbrida FTS + semántica cuando está disponible) o lista recuerdos personales guardados sobre el usuario.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      category: {
        type: 'string',
        enum: [...MEMORY_CATEGORIES],
        description: 'Categoría opcional para filtrar recuerdos.',
      },
      kind: {
        type: 'string',
        enum: [...MEMORY_KINDS],
        description: 'Tipo de procedencia opcional: fact, preference, decision o hypothesis.',
      },
      project: {
        type: 'string',
        maxLength: 64,
        description: 'Nombre opcional del proyecto para filtrar recuerdos.',
      },
      query: {
        type: 'string',
        maxLength: 200,
        description: 'Consulta opcional para búsqueda híbrida por significado o palabras clave.',
      },
      includeOutdated: {
        type: 'boolean',
        description: 'Si es true, incluye también recuerdos marcados como desactualizados.',
      },
      limit: LIMIT_PARAMETER,
    },
    additionalProperties: false,
  };
  readonly argsType = MemoryRecallArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: MemoryRecallArgs, context: ToolContext) {
    if (args.query?.trim()) {
      const { items, truncated } = await limited(args.limit, (take) =>
        this.profile.searchMemories(context.user, args.query!, {
          category: args.category,
          kind: args.kind,
          project: args.project,
          includeOutdated: args.includeOutdated === true,
          limit: take,
        }),
      );
      return { count: items.length, truncated, memories: items };
    }
    const { items, truncated } = await limited(args.limit, (take) =>
      this.profile.listMemories(context.user, {
        category: args.category,
        kind: args.kind,
        project: args.project,
        status: args.includeOutdated === true ? 'all' : 'active',
        limit: take,
      }),
    );
    return { count: items.length, truncated, memories: items };
  }
}

export class MemoryRememberArgs {
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @IsOptional()
  @IsIn(MEMORY_KINDS)
  kind?: MemoryKind;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  sourceDetail?: string;

  @IsOptional()
  @IsUUID()
  supersedesId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  content!: string;
}

/** L1: store a concise personal fact, preference, routine or technical decision learned from the user. */
@Injectable()
export class MemoryRememberTool implements ToolDefinition<MemoryRememberArgs> {
  readonly id = 'memory.remember';
  readonly description =
    'Guarda un recuerdo breve y útil sobre el usuario (preferencia, rutina, dato, proyecto o decisión), con procedencia opcional y detección de conflictos.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      category: {
        type: 'string',
        enum: [...MEMORY_CATEGORIES],
        description: 'Categoría del recuerdo: general, preference, routine, fact, project o decision.',
      },
      kind: {
        type: 'string',
        enum: [...MEMORY_KINDS],
        description: 'Naturaleza del dato: fact, preference, decision o hypothesis.',
      },
      project: {
        type: 'string',
        maxLength: 64,
        description: 'Proyecto relacionado opcional (ej. jarvis-homelab).',
      },
      sourceDetail: {
        type: 'string',
        maxLength: 200,
        description: 'Origen o contexto opcional de dónde surgió este recuerdo.',
      },
      supersedesId: {
        type: 'string',
        format: 'uuid',
        description: 'UUID de un recuerdo previo que este nuevo dato reemplaza (lo marca como outdated).',
      },
      content: {
        type: 'string',
        minLength: 1,
        maxLength: 500,
        description: 'Texto conciso a recordar.',
      },
    },
    required: ['content'],
    additionalProperties: false,
  };
  readonly argsType = MemoryRememberArgs;

  constructor(private readonly profile: ProfileService) {}

  execute(args: MemoryRememberArgs, context: ToolContext) {
    return this.profile.createMemory(
      context.user,
      {
        category: args.category,
        kind: args.kind,
        project: args.project,
        sourceDetail: args.sourceDetail,
        supersedesId: args.supersedesId,
        content: args.content,
      },
      originOf(context),
    );
  }
}

export class MemoryUpdateArgs {
  @IsUUID()
  memoryId!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  content?: string;

  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @IsOptional()
  @IsIn(MEMORY_KINDS)
  kind?: MemoryKind;

  @IsOptional()
  @IsIn(MEMORY_STATUSES)
  status?: MemoryStatus;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;
}

/** L1: correct an existing memory or mark it outdated/active without deleting history. */
@Injectable()
export class MemoryUpdateTool implements ToolDefinition<MemoryUpdateArgs> {
  readonly id = 'memory.update';
  readonly description =
    'Actualiza el texto, categoría, tipo, proyecto o estado (active/outdated) de un recuerdo personal por su ID.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      memoryId: { type: 'string', format: 'uuid', description: 'UUID del recuerdo a modificar.' },
      content: { type: 'string', minLength: 1, maxLength: 500, description: 'Nuevo texto del recuerdo.' },
      category: { type: 'string', enum: [...MEMORY_CATEGORIES], description: 'Nueva categoría opcional.' },
      kind: { type: 'string', enum: [...MEMORY_KINDS], description: 'Nuevo tipo opcional.' },
      status: { type: 'string', enum: [...MEMORY_STATUSES], description: 'Estado: active o outdated.' },
      project: { type: 'string', maxLength: 64, description: 'Proyecto opcional (cadena vacía para quitarlo).' },
    },
    required: ['memoryId'],
    additionalProperties: false,
  };
  readonly argsType = MemoryUpdateArgs;

  constructor(private readonly profile: ProfileService) {}

  execute(args: MemoryUpdateArgs, context: ToolContext) {
    return this.profile.updateMemory(
      context.user,
      args.memoryId,
      {
        content: args.content,
        category: args.category,
        kind: args.kind,
        status: args.status,
        project: args.project,
      },
      originOf(context),
    );
  }
}

export class MemoryForgetArgs {
  @IsUUID()
  memoryId!: string;
}

/** L1: delete one of the current user's personal memories by ID. */
@Injectable()
export class MemoryForgetTool implements ToolDefinition<MemoryForgetArgs> {
  readonly id = 'memory.forget';
  readonly description = 'Elimina un recuerdo personal guardado por su ID (solo del usuario actual).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      memoryId: { type: 'string', format: 'uuid', description: 'UUID del recuerdo a eliminar.' },
    },
    required: ['memoryId'],
    additionalProperties: false,
  };
  readonly argsType = MemoryForgetArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: MemoryForgetArgs, context: ToolContext) {
    await this.profile.deleteMemory(context.user, args.memoryId, originOf(context));
    return { deleted: true, memoryId: args.memoryId };
  }
}

export class KnowledgeSearchArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  query!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;
}

/** L0: search the current user's personal RAG knowledge chunks. */
@Injectable()
export class KnowledgeSearchTool implements ToolDefinition<KnowledgeSearchArgs> {
  readonly id = 'knowledge.search';
  readonly description =
    'Busca fragmentos relevantes en la base de conocimiento personal (notas técnicas y documentación de proyectos).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 200, description: 'Pregunta o términos clave a buscar.' },
      project: { type: 'string', maxLength: 64, description: 'Proyecto opcional para acotar la búsqueda.' },
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 6, description: 'Cantidad máxima de fragmentos (1-20).' },
    },
    required: ['query'],
    additionalProperties: false,
  };
  readonly argsType = KnowledgeSearchArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: KnowledgeSearchArgs, context: ToolContext) {
    const items = await this.profile.searchKnowledge(context.user, args.query, {
      project: args.project,
      limit: args.limit ?? 6,
    });
    return { count: items.length, results: items };
  }
}

export class KnowledgeSaveNoteArgs {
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
  @MaxLength(64)
  project?: string;
}

/** L1: save or replace a technical note inside the user's personal RAG knowledge base. */
@Injectable()
export class KnowledgeSaveNoteTool implements ToolDefinition<KnowledgeSaveNoteArgs> {
  readonly id = 'knowledge.save_note';
  readonly description =
    'Guarda o actualiza una nota o documento en la base de conocimiento personal (RAG local) para consultas futuras.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200, description: 'Título de la nota o documento.' },
      content: { type: 'string', minLength: 1, maxLength: 32_000, description: 'Contenido completo a indexar.' },
      project: { type: 'string', maxLength: 64, description: 'Proyecto asociado opcional.' },
    },
    required: ['title', 'content'],
    additionalProperties: false,
  };
  readonly argsType = KnowledgeSaveNoteArgs;

  constructor(private readonly profile: ProfileService) {}

  execute(args: KnowledgeSaveNoteArgs, context: ToolContext) {
    return this.profile.upsertKnowledgeDocument(
      context.user,
      { title: args.title, content: args.content, project: args.project, sourceType: 'note' },
      originOf(context),
    );
  }
}

export class ReminderListArgs {
  @IsOptional()
  @IsIn(REMINDER_STATUSES)
  status?: ReminderStatus;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LIST_TOOL_MAX_LIMIT)
  limit?: number;
}

/** L0: list the current user's reminders. */
@Injectable()
export class ReminderListTool implements ToolDefinition<ReminderListArgs> {
  readonly id = 'reminder.list';
  readonly description = 'Lista los recordatorios del usuario (por defecto los pendientes).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      status: {
        type: 'string',
        enum: [...REMINDER_STATUSES],
        description: 'Estado a filtrar: pending (por defecto), completed o cancelled.',
      },
      limit: LIMIT_PARAMETER,
    },
    additionalProperties: false,
  };
  readonly argsType = ReminderListArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: ReminderListArgs, context: ToolContext) {
    const { items, truncated } = await limited(args.limit, (take) =>
      this.profile.listReminders(context.user, { status: args.status ?? 'pending', limit: take }),
    );
    return { count: items.length, truncated, reminders: items };
  }
}

export class ReminderCreateArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsISO8601()
  dueAt!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1_000)
  notes?: string;
}

/** L1: create a reminder for the current user. */
@Injectable()
export class ReminderCreateTool implements ToolDefinition<ReminderCreateArgs> {
  readonly id = 'reminder.create';
  readonly description = 'Crea un recordatorio con título y fecha/hora ISO-8601 para el usuario actual.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200, description: 'Título breve del recordatorio.' },
      dueAt: {
        type: 'string',
        description: 'Fecha y hora en formato ISO-8601 con zona horaria (ej. 2026-12-23T09:00:00-03:00).',
      },
      notes: { type: 'string', maxLength: 1000, description: 'Notas adicionales opcionales.' },
    },
    required: ['title', 'dueAt'],
    additionalProperties: false,
  };
  readonly argsType = ReminderCreateArgs;

  constructor(private readonly profile: ProfileService) {}

  execute(args: ReminderCreateArgs, context: ToolContext) {
    return this.profile.createReminder(
      context.user,
      { title: args.title, dueAt: args.dueAt, notes: args.notes },
      originOf(context),
    );
  }
}

export class ReminderCompleteArgs {
  @IsUUID()
  reminderId!: string;
}

/** L1: mark one of the current user's reminders as completed. */
@Injectable()
export class ReminderCompleteTool implements ToolDefinition<ReminderCompleteArgs> {
  readonly id = 'reminder.complete';
  readonly description = 'Marca como completado un recordatorio del usuario actual por su ID.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      reminderId: { type: 'string', format: 'uuid', description: 'UUID del recordatorio a completar.' },
    },
    required: ['reminderId'],
    additionalProperties: false,
  };
  readonly argsType = ReminderCompleteArgs;

  constructor(private readonly profile: ProfileService) {}

  execute(args: ReminderCompleteArgs, context: ToolContext) {
    return this.profile.updateReminder(context.user, args.reminderId, { status: 'completed' }, originOf(context));
  }
}

export class KnowledgeNavigateArgs {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;

  @IsOptional()
  @IsIn(['memory', 'knowledge', 'note', 'project', 'task', 'reminder', 'automation', 'conversation'], { each: true })
  types?: ('memory' | 'knowledge' | 'note' | 'project' | 'task' | 'reminder' | 'automation' | 'conversation')[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  limitPerType?: number;
}

/** L0: cross-entity navigation over all user-owned personal records (ADR-0028). */
@Injectable()
export class KnowledgeNavigateTool implements ToolDefinition<KnowledgeNavigateArgs> {
  readonly id = 'knowledge.navigate';
  readonly description =
    'Busca y navega por TODAS las entidades personales del usuario (notas, recuerdos, conocimiento RAG, proyectos, tareas, recordatorios, automatizaciones y chats) devolviendo sus IDs reales. Usala siempre antes de editar o borrar si no tenés el ID exacto; nunca le pidas UUIDs al usuario.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', maxLength: 200, description: 'Texto a buscar (opcional; vacío devuelve lo más reciente).' },
      types: {
        type: 'array',
        items: {
          type: 'string',
          enum: ['memory', 'knowledge', 'note', 'project', 'task', 'reminder', 'automation', 'conversation'],
        },
        description: 'Filtrar por tipos de entidad opcionales.',
      },
      limitPerType: { type: 'integer', minimum: 1, maximum: 20, description: 'Máximo por tipo (por defecto 8).' },
    },
    additionalProperties: false,
  };
  readonly argsType = KnowledgeNavigateArgs;

  constructor(private readonly profile: ProfileService) {}

  execute(args: KnowledgeNavigateArgs, context: ToolContext) {
    return this.profile.navigateAllEntities(context.user, {
      query: args.query,
      types: args.types,
      limitPerType: args.limitPerType,
    });
  }
}

export class KnowledgeDeleteNoteArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  sourceKey?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;
}

/** L1: delete a document/note from the personal RAG knowledge base. */
@Injectable()
export class KnowledgeDeleteNoteTool implements ToolDefinition<KnowledgeDeleteNoteArgs> {
  readonly id = 'knowledge.delete_note';
  readonly description =
    'Elimina un documento o nota de la base de conocimiento RAG por sourceKey o por título exacto/coincidente.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      sourceKey: { type: 'string', maxLength: 200, description: 'Clave sourceKey devuelta por knowledge.navigate.' },
      title: { type: 'string', maxLength: 200, description: 'Título del documento si no tenés sourceKey.' },
    },
    additionalProperties: false,
  };
  readonly argsType = KnowledgeDeleteNoteArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: KnowledgeDeleteNoteArgs, context: ToolContext) {
    let sourceKey = args.sourceKey?.trim();
    if (!sourceKey && args.title?.trim()) {
      const docs = await this.profile.listKnowledgeDocuments(context.user, {});
      const target = args.title.trim().toLowerCase();
      const match = docs.find((d) => d.title.toLowerCase() === target) ?? docs.find((d) => d.title.toLowerCase().includes(target));
      sourceKey = match?.sourceKey;
    }
    if (!sourceKey) {
      return { deleted: false, message: 'No se encontró el documento de conocimiento para eliminar.' };
    }
    await this.profile.deleteKnowledgeDocument(context.user, { sourceType: 'note', sourceKey }, originOf(context));
    return { deleted: true, sourceKey };
  }
}

export class ReminderDeleteArgs {
  @IsUUID()
  reminderId!: string;
}

/** L1: delete a reminder owned by the current user. */
@Injectable()
export class ReminderDeleteTool implements ToolDefinition<ReminderDeleteArgs> {
  readonly id = 'reminder.delete';
  readonly description = 'Elimina un recordatorio del usuario actual por su ID (usá reminder.list o knowledge.navigate antes).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      reminderId: { type: 'string', format: 'uuid', description: 'UUID del recordatorio a eliminar.' },
    },
    required: ['reminderId'],
    additionalProperties: false,
  };
  readonly argsType = ReminderDeleteArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: ReminderDeleteArgs, context: ToolContext) {
    await this.profile.deleteReminder(context.user, args.reminderId, originOf(context));
    return { deleted: true, reminderId: args.reminderId };
  }
}

export const PERSONAL_TOOLS = [
  CurrentTimeTool,
  MemoryRecallTool,
  MemoryRememberTool,
  MemoryUpdateTool,
  MemoryForgetTool,
  KnowledgeNavigateTool,
  KnowledgeSearchTool,
  KnowledgeSaveNoteTool,
  KnowledgeDeleteNoteTool,
  ReminderListTool,
  ReminderCreateTool,
  ReminderCompleteTool,
  ReminderDeleteTool,
];
