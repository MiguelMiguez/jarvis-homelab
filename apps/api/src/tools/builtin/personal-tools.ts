import { Injectable } from '@nestjs/common';
import { Transform } from 'class-transformer';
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
import type {
  KnowledgeSourceType,
  MemoryCategory,
  MemoryKind,
  MemoryStatus,
  ReminderStatus,
} from '../../generated/prisma/client.js';
import {
  KNOWLEDGE_SOURCE_TYPES,
  MEMORY_CATEGORIES,
  MEMORY_KINDS,
  MEMORY_STATUSES,
  REMINDER_STATUSES,
} from '../../profile/dto/profile.dto.js';
import { DEFAULT_TIMEZONE, formatLocalDateTime, normalizeReminderDueAt } from '../../profile/locale.js';
import { ProfileService, type ChangeOrigin } from '../../profile/profile.service.js';
import { ToolError } from '../tool-error.js';
import {
  NO_PARAMETERS,
  NoArguments,
  type ToolContext,
  type ToolDefinition,
  type ToolParametersSchema,
} from '../tool.types.js';
import { isUuid, normalizeLookup, resolveUniqueEntity } from './entity-match.js';

function normalizeDueAtTransform({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2})?)$/.test(trimmed) ? trimmed.replace(' ', 'T') : trimmed;
}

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

async function resolveMemoryId(
  profile: ProfileService,
  user: ToolContext['user'],
  rawId?: string,
  rawQuery?: string,
): Promise<string> {
  const candidate = rawId?.trim() || rawQuery?.trim();
  if (!candidate) {
    throw new ToolError('invalid_arguments', 'Indicá memoryId o currentContent/content del recuerdo.');
  }
  if (isUuid(candidate)) return candidate;

  const active = await profile.listMemories(user, { status: 'active', limit: LIST_TOOL_MAX_LIMIT });
  try {
    return resolveUniqueEntity(active, candidate, {
      label: 'recuerdo',
      getId: (m) => m.id,
      getNames: (m) => [m.content],
    }).id;
  } catch {
    const all = await profile.listMemories(user, { status: 'all', limit: LIST_TOOL_MAX_LIMIT });
    return resolveUniqueEntity(all, candidate, {
      label: 'recuerdo',
      getId: (m) => m.id,
      getNames: (m) => [m.content],
    }).id;
  }
}

export class MemoryUpdateArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  memoryId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  currentContent?: string;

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
    'Actualiza el texto, categoría, tipo, proyecto o estado (active/outdated) de un recuerdo personal por UUID o texto aproximado (resolución difusa).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      memoryId: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'UUID del recuerdo a modificar (o texto aproximado si no tenés el UUID).',
      },
      currentContent: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'Texto aproximado del recuerdo actual si no tenés el UUID.',
      },
      content: { type: 'string', minLength: 1, maxLength: 500, description: 'Nuevo texto del recuerdo.' },
      category: { type: 'string', enum: [...MEMORY_CATEGORIES], description: 'Nueva categoría opcional.' },
      kind: { type: 'string', enum: [...MEMORY_KINDS], description: 'Nuevo tipo opcional.' },
      status: { type: 'string', enum: [...MEMORY_STATUSES], description: 'Estado: active o outdated.' },
      project: { type: 'string', maxLength: 64, description: 'Proyecto opcional (cadena vacía para quitarlo).' },
    },
    additionalProperties: false,
  };
  readonly argsType = MemoryUpdateArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: MemoryUpdateArgs, context: ToolContext) {
    const id = await resolveMemoryId(this.profile, context.user, args.memoryId, args.currentContent);
    return this.profile.updateMemory(
      context.user,
      id,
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
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  memoryId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  content?: string;
}

/** L1: delete one of the current user's personal memories by ID or fuzzy content. */
@Injectable()
export class MemoryForgetTool implements ToolDefinition<MemoryForgetArgs> {
  readonly id = 'memory.forget';
  readonly description = 'Elimina un recuerdo personal guardado por UUID o texto aproximado (solo del usuario actual).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      memoryId: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'UUID del recuerdo a eliminar (o texto aproximado si no tenés el UUID).',
      },
      content: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'Texto aproximado del recuerdo si no tenés el UUID.',
      },
    },
    additionalProperties: false,
  };
  readonly argsType = MemoryForgetArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: MemoryForgetArgs, context: ToolContext) {
    const id = await resolveMemoryId(this.profile, context.user, args.memoryId, args.content);
    await this.profile.deleteMemory(context.user, id, originOf(context));
    return { deleted: true, memoryId: id };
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

export class KnowledgeListArgs {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  project?: string;

  @IsOptional()
  @IsIn(KNOWLEDGE_SOURCE_TYPES)
  sourceType?: KnowledgeSourceType;
}

/** L0: list indexed RAG documents owned by the current user. */
@Injectable()
export class KnowledgeListTool implements ToolDefinition<KnowledgeListArgs> {
  readonly id = 'knowledge.list';
  readonly description =
    'Lista los documentos indexados en la base de conocimiento personal (RAG local), con filtro opcional por proyecto o tipo.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      project: { type: 'string', maxLength: 64, description: 'Proyecto opcional para filtrar.' },
      sourceType: {
        type: 'string',
        enum: [...KNOWLEDGE_SOURCE_TYPES],
        description: 'Tipo opcional: note, project_doc o conversation_summary.',
      },
    },
    additionalProperties: false,
  };
  readonly argsType = KnowledgeListArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: KnowledgeListArgs, context: ToolContext) {
    const docs = await this.profile.listKnowledgeDocuments(context.user, { project: args.project });
    const filtered = args.sourceType ? docs.filter((d) => d.sourceType === args.sourceType) : docs;
    return { count: filtered.length, documents: filtered };
  }
}

export class KnowledgeReadArgs {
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

  @IsOptional()
  @IsIn(KNOWLEDGE_SOURCE_TYPES)
  sourceType?: KnowledgeSourceType;
}

/** L0: read full reconstructed content of a personal RAG document by sourceKey or title. */
@Injectable()
export class KnowledgeReadTool implements ToolDefinition<KnowledgeReadArgs> {
  readonly id = 'knowledge.read';
  readonly description =
    'Lee el contenido completo reconstruido de un documento del RAG personal por sourceKey o título aproximado.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      sourceKey: { type: 'string', minLength: 1, maxLength: 200, description: 'Clave sourceKey del documento.' },
      title: { type: 'string', minLength: 1, maxLength: 200, description: 'Título aproximado si no tenés sourceKey.' },
      sourceType: {
        type: 'string',
        enum: [...KNOWLEDGE_SOURCE_TYPES],
        description: 'Tipo opcional: note, project_doc o conversation_summary.',
      },
    },
    additionalProperties: false,
  };
  readonly argsType = KnowledgeReadArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: KnowledgeReadArgs, context: ToolContext) {
    const candidate = args.sourceKey?.trim() || args.title?.trim();
    if (!candidate) {
      throw new ToolError('invalid_arguments', 'Indicá sourceKey o title del documento RAG.');
    }
    const docs = await this.profile.listKnowledgeDocuments(context.user, {});
    const filtered = args.sourceType ? docs.filter((d) => d.sourceType === args.sourceType) : docs;
    const match =
      (args.sourceKey
        ? filtered.find((d) => d.sourceKey === args.sourceKey!.trim())
        : undefined) ??
      resolveUniqueEntity(filtered, candidate, {
        label: 'documento RAG',
        getId: (d) => d.sourceKey,
        getNames: (d) => [d.title, d.sourceKey],
        formatCandidate: (d) => `"${d.title}" (${d.sourceType}:${d.sourceKey})`,
      });
    return this.profile.getKnowledgeDocument(context.user, {
      sourceType: args.sourceType ?? match.sourceType,
      sourceKey: match.sourceKey,
    });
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

  @IsOptional()
  @IsIn(['note', 'project_doc'])
  sourceType?: 'note' | 'project_doc';

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  sourceKey?: string;
}

/** L1: save or replace a technical note/project doc inside the user's personal RAG knowledge base. */
@Injectable()
export class KnowledgeSaveNoteTool implements ToolDefinition<KnowledgeSaveNoteArgs> {
  readonly id = 'knowledge.save_note';
  readonly description =
    'Guarda o actualiza una nota o documento (note / project_doc) en la base de conocimiento personal (RAG local). Podés pasar sourceKey para actualizar uno existente.';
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
      sourceType: {
        type: 'string',
        enum: ['note', 'project_doc'],
        description: 'Tipo de documento (por defecto note).',
      },
      sourceKey: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'Clave sourceKey opcional para actualizar un documento existente.',
      },
    },
    required: ['title', 'content'],
    additionalProperties: false,
  };
  readonly argsType = KnowledgeSaveNoteArgs;

  constructor(private readonly profile: ProfileService) {}

  execute(args: KnowledgeSaveNoteArgs, context: ToolContext) {
    return this.profile.upsertKnowledgeDocument(
      context.user,
      {
        title: args.title,
        content: args.content,
        project: args.project,
        sourceType: args.sourceType ?? 'note',
        ...(args.sourceKey && { sourceKey: args.sourceKey }),
      },
      originOf(context),
    );
  }
}

export class ReminderListArgs {
  @IsOptional()
  @IsIn(REMINDER_STATUSES)
  status?: ReminderStatus;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;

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
  readonly description = 'Lista los recordatorios del usuario (por defecto los pendientes), opcionalmente filtrados por texto.';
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
      query: {
        type: 'string',
        maxLength: 200,
        description: 'Filtro opcional de texto en título o notas (insensible a acentos/mayúsculas).',
      },
      limit: LIMIT_PARAMETER,
    },
    additionalProperties: false,
  };
  readonly argsType = ReminderListArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: ReminderListArgs, context: ToolContext) {
    const query = args.query?.trim();
    if (!query) {
      const { items, truncated } = await limited(args.limit, (take) =>
        this.profile.listReminders(context.user, { status: args.status ?? 'pending', limit: take }),
      );
      return { count: items.length, truncated, reminders: items };
    }
    const needle = normalizeLookup(query);
    const all = await this.profile.listReminders(context.user, {
      status: args.status ?? 'pending',
      limit: LIST_TOOL_MAX_LIMIT,
    });
    const matched = all.filter((r) => {
      const hay = `${normalizeLookup(r.title)} ${normalizeLookup(r.notes ?? '')}`;
      return needle.length > 0 && hay.includes(needle);
    });
    const take = args.limit ?? LIST_TOOL_DEFAULT_LIMIT;
    const items = matched.slice(0, take);
    return { count: items.length, truncated: matched.length > take, reminders: items };
  }
}

export class ReminderCreateArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @Transform(normalizeDueAtTransform)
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
  readonly description =
    'Crea un recordatorio con título y fecha/hora ISO-8601 para el usuario actual (si omitís zona horaria, usa automáticamente la zona horaria del usuario).';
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
        description:
          'Fecha y hora en formato ISO-8601 (ej. 2026-12-23T09:00:00-03:00 o 2026-12-23 09:00). Si no trae offset se interpreta en la zona horaria local del usuario.',
      },
      notes: { type: 'string', maxLength: 1000, description: 'Notas adicionales opcionales.' },
    },
    required: ['title', 'dueAt'],
    additionalProperties: false,
  };
  readonly argsType = ReminderCreateArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: ReminderCreateArgs, context: ToolContext) {
    const profile = await this.profile.getProfile(context.user);
    const dueAt = normalizeReminderDueAt(args.dueAt, profile?.timezone ?? DEFAULT_TIMEZONE);
    return this.profile.createReminder(
      context.user,
      { title: args.title, dueAt, notes: args.notes },
      originOf(context),
    );
  }
}

async function resolveReminderId(
  profile: ProfileService,
  user: ToolContext['user'],
  rawId?: string,
  rawTitle?: string,
): Promise<string> {
  const candidate = rawId?.trim() || rawTitle?.trim();
  if (!candidate) {
    throw new ToolError('invalid_arguments', 'Indicá reminderId o currentTitle/title del recordatorio.');
  }
  if (isUuid(candidate)) return candidate;

  const pending = await profile.listReminders(user, { status: 'pending', limit: LIST_TOOL_MAX_LIMIT });
  try {
    return resolveUniqueEntity(pending, candidate, {
      label: 'recordatorio',
      getId: (r) => r.id,
      getNames: (r) => [r.title],
    }).id;
  } catch {
    const all = await profile.listReminders(user, { limit: LIST_TOOL_MAX_LIMIT });
    return resolveUniqueEntity(all, candidate, {
      label: 'recordatorio',
      getId: (r) => r.id,
      getNames: (r) => [r.title],
    }).id;
  }
}

export class ReminderUpdateArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reminderId?: string;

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
  @Transform(normalizeDueAtTransform)
  @IsISO8601()
  dueAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1_000)
  notes?: string;

  @IsOptional()
  @IsIn(REMINDER_STATUSES)
  status?: ReminderStatus;
}

/** L1: edit title, due date, notes or status of an existing reminder by UUID or title. */
@Injectable()
export class ReminderUpdateTool implements ToolDefinition<ReminderUpdateArgs> {
  readonly id = 'reminder.update';
  readonly description =
    'Actualiza el título, fecha/hora, notas o estado de un recordatorio existente. Acepta UUID en reminderId o el título actual en currentTitle (resolución aproximada).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      reminderId: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'UUID del recordatorio (o título actual si no tenés el UUID).',
      },
      currentTitle: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'Título actual del recordatorio a modificar.',
      },
      title: { type: 'string', minLength: 1, maxLength: 200, description: 'Nuevo título.' },
      dueAt: {
        type: 'string',
        description: 'Nueva fecha/hora ISO-8601 (si no trae offset se interpreta en la zona horaria del usuario).',
      },
      notes: { type: 'string', maxLength: 1000, description: 'Nuevas notas.' },
      status: { type: 'string', enum: [...REMINDER_STATUSES], description: 'Nuevo estado: pending, completed o cancelled.' },
    },
    additionalProperties: false,
  };
  readonly argsType = ReminderUpdateArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: ReminderUpdateArgs, context: ToolContext) {
    if (
      args.title === undefined &&
      args.dueAt === undefined &&
      args.notes === undefined &&
      args.status === undefined
    ) {
      throw new ToolError(
        'invalid_arguments',
        'Indicá al menos un campo a modificar (title, dueAt, notes o status).',
      );
    }
    const id = await resolveReminderId(this.profile, context.user, args.reminderId, args.currentTitle);
    const patch: { title?: string; dueAt?: string; notes?: string; status?: ReminderStatus } = {};
    if (args.title !== undefined) patch.title = args.title;
    if (args.notes !== undefined) patch.notes = args.notes;
    if (args.status !== undefined) patch.status = args.status;
    if (args.dueAt !== undefined) {
      const profile = await this.profile.getProfile(context.user);
      patch.dueAt = normalizeReminderDueAt(args.dueAt, profile?.timezone ?? DEFAULT_TIMEZONE);
    }
    return this.profile.updateReminder(context.user, id, patch, originOf(context));
  }
}

export class ReminderTargetArgs {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reminderId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;
}

/** L1: mark one of the current user's reminders as completed. */
@Injectable()
export class ReminderCompleteTool implements ToolDefinition<ReminderTargetArgs> {
  readonly id = 'reminder.complete';
  readonly description = 'Marca como completado un recordatorio del usuario actual por UUID o título.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      reminderId: { type: 'string', minLength: 1, maxLength: 200, description: 'UUID o título del recordatorio a completar.' },
      title: { type: 'string', minLength: 1, maxLength: 200, description: 'Título del recordatorio si no tenés el UUID.' },
    },
    additionalProperties: false,
  };
  readonly argsType = ReminderTargetArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: ReminderTargetArgs, context: ToolContext) {
    const id = await resolveReminderId(this.profile, context.user, args.reminderId, args.title);
    return this.profile.updateReminder(context.user, id, { status: 'completed' }, originOf(context));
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

  @IsOptional()
  @IsIn(KNOWLEDGE_SOURCE_TYPES)
  sourceType?: KnowledgeSourceType;
}

/** L1: delete a document/note from the personal RAG knowledge base. */
@Injectable()
export class KnowledgeDeleteNoteTool implements ToolDefinition<KnowledgeDeleteNoteArgs> {
  readonly id = 'knowledge.delete_note';
  readonly description =
    'Elimina un documento o nota de la base de conocimiento RAG por sourceKey o por título exacto/coincidente (soporta note, project_doc y conversation_summary).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      sourceKey: { type: 'string', maxLength: 200, description: 'Clave sourceKey devuelta por knowledge.navigate.' },
      title: { type: 'string', maxLength: 200, description: 'Título del documento si no tenés sourceKey.' },
      sourceType: {
        type: 'string',
        enum: [...KNOWLEDGE_SOURCE_TYPES],
        description: 'Tipo opcional de documento (note, project_doc o conversation_summary).',
      },
    },
    additionalProperties: false,
  };
  readonly argsType = KnowledgeDeleteNoteArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: KnowledgeDeleteNoteArgs, context: ToolContext) {
    const candidate = args.sourceKey?.trim() || args.title?.trim();
    if (!candidate) {
      throw new ToolError('invalid_arguments', 'Indicá sourceKey o title del documento RAG a eliminar.');
    }
    const docs = await this.profile.listKnowledgeDocuments(context.user, {});
    const filtered = args.sourceType ? docs.filter((d) => d.sourceType === args.sourceType) : docs;
    const match =
      (args.sourceKey
        ? filtered.find((d) => d.sourceKey === args.sourceKey!.trim())
        : undefined) ??
      resolveUniqueEntity(filtered, candidate, {
        label: 'documento RAG',
        getId: (d) => d.sourceKey,
        getNames: (d) => [d.title, d.sourceKey],
        formatCandidate: (d) => `"${d.title}" (${d.sourceType}:${d.sourceKey})`,
      });
    const resolvedType: KnowledgeSourceType = args.sourceType ?? match.sourceType;
    await this.profile.deleteKnowledgeDocument(
      context.user,
      { sourceType: resolvedType, sourceKey: match.sourceKey },
      originOf(context),
    );
    return { deleted: true, sourceType: resolvedType, sourceKey: match.sourceKey };
  }
}

/** L1: delete a reminder owned by the current user. */
@Injectable()
export class ReminderDeleteTool implements ToolDefinition<ReminderTargetArgs> {
  readonly id = 'reminder.delete';
  readonly description = 'Elimina un recordatorio del usuario actual por UUID o título.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      reminderId: { type: 'string', minLength: 1, maxLength: 200, description: 'UUID o título del recordatorio a eliminar.' },
      title: { type: 'string', minLength: 1, maxLength: 200, description: 'Título del recordatorio si no tenés el UUID.' },
    },
    additionalProperties: false,
  };
  readonly argsType = ReminderTargetArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: ReminderTargetArgs, context: ToolContext) {
    const id = await resolveReminderId(this.profile, context.user, args.reminderId, args.title);
    await this.profile.deleteReminder(context.user, id, originOf(context));
    return { deleted: true, reminderId: id };
  }
}

export const PERSONAL_TOOLS = [
  CurrentTimeTool,
  MemoryRecallTool,
  MemoryRememberTool,
  MemoryUpdateTool,
  MemoryForgetTool,
  KnowledgeNavigateTool,
  KnowledgeListTool,
  KnowledgeReadTool,
  KnowledgeSearchTool,
  KnowledgeSaveNoteTool,
  KnowledgeDeleteNoteTool,
  ReminderListTool,
  ReminderCreateTool,
  ReminderUpdateTool,
  ReminderCompleteTool,
  ReminderDeleteTool,
];
