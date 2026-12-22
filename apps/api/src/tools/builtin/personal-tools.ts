import { Injectable } from '@nestjs/common';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { MemoryCategory, ReminderStatus } from '../../generated/prisma/client.js';
import { MEMORY_CATEGORIES, REMINDER_STATUSES } from '../../profile/dto/profile.dto.js';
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
  @IsString()
  @MaxLength(100)
  query?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LIST_TOOL_MAX_LIMIT)
  limit?: number;
}

/** L0: search or list the current user's personal memories. */
@Injectable()
export class MemoryRecallTool implements ToolDefinition<MemoryRecallArgs> {
  readonly id = 'memory.recall';
  readonly description = 'Busca o lista recuerdos personales guardados sobre el usuario.';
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
      query: {
        type: 'string',
        maxLength: 100,
        description: 'Texto opcional para buscar dentro del contenido de los recuerdos.',
      },
      limit: LIMIT_PARAMETER,
    },
    additionalProperties: false,
  };
  readonly argsType = MemoryRecallArgs;

  constructor(private readonly profile: ProfileService) {}

  async execute(args: MemoryRecallArgs, context: ToolContext) {
    const { items, truncated } = await limited(args.limit, (take) =>
      this.profile.listMemories(context.user, { category: args.category, q: args.query, limit: take }),
    );
    return { count: items.length, truncated, memories: items };
  }
}

export class MemoryRememberArgs {
  @IsOptional()
  @IsIn(MEMORY_CATEGORIES)
  category?: MemoryCategory;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  content!: string;
}

/** L1: store a concise personal fact, preference, or routine learned from the user. */
@Injectable()
export class MemoryRememberTool implements ToolDefinition<MemoryRememberArgs> {
  readonly id = 'memory.remember';
  readonly description =
    'Guarda un recuerdo breve y útil sobre el usuario (preferencia, rutina, dato personal o proyecto).';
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
        description: 'Categoría del recuerdo: general, preference, routine, fact o project.',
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
      { category: args.category, content: args.content },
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

export const PERSONAL_TOOLS = [
  CurrentTimeTool,
  MemoryRecallTool,
  MemoryRememberTool,
  MemoryForgetTool,
  ReminderListTool,
  ReminderCreateTool,
  ReminderCompleteTool,
];
