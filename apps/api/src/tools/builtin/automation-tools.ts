import { Injectable } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AUTOMATION_ACTION_TYPES, type AutomationActionTypeValue } from '../../automation/dto/automation.dto.js';
import { UserAutomationsService } from '../../automation/user-automations.service.js';
import { ToolError } from '../tool-error.js';
import { NO_PARAMETERS, NoArguments, type ToolContext, type ToolDefinition, type ToolParametersSchema } from '../tool.types.js';
import { isUuid, resolveUniqueEntity } from './entity-match.js';

const ROLES = ['admin', 'member'] as const;

async function resolveAutomation(
  automations: UserAutomationsService,
  user: ToolContext['user'],
  id?: string,
  name?: string,
) {
  const raw = id?.trim() || name?.trim();
  if (!raw) throw new ToolError('invalid_arguments', 'Indicá id o name/currentName de la automatización.');
  if (isUuid(raw)) {
    const list = await automations.list(user);
    return list.find((a) => a.id.toLowerCase() === raw.toLowerCase()) ?? { id: raw, actionConfig: {} as Record<string, unknown> };
  }
  const list = await automations.list(user);
  return resolveUniqueEntity(list, raw, {
    label: 'automatización',
    getId: (a) => a.id,
    getNames: (a) => [a.name],
  });
}

@Injectable()
export class AutomationListTool implements ToolDefinition<NoArguments> {
  readonly id = 'automation.list';
  readonly description = 'Lista las automatizaciones configurables del usuario actual (acciones seguras L0/L1).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly automations: UserAutomationsService) {}

  execute(_args: NoArguments, ctx: ToolContext): Promise<unknown> {
    return this.automations.list(ctx.user);
  }
}

export class AutomationCreateArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  scheduleHour!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(59)
  scheduleMinute?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @IsIn(AUTOMATION_ACTION_TYPES)
  actionType!: AutomationActionTypeValue;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;

  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  prompt?: string;

  @IsOptional()
  @IsBoolean()
  notifyOnComplete?: boolean;

  @IsOptional()
  @IsBoolean()
  respectQuietHours?: boolean;
}

@Injectable()
export class AutomationCreateTool implements ToolDefinition<AutomationCreateArgs> {
  readonly id = 'automation.create';
  readonly description =
    'Crea una automatización programada segura L0/L1. Usá actionType="assistant_prompt" con un prompt detallado cuando la rutina deba buscar en la web, resumir noticias, leer/escribir Notion, Google Drive o GitHub, o encadenar herramientas; usá notify_message SOLO para textos fijos sin IA. Si debe correr en horario silencioso sin avisar todavía, pasá notifyOnComplete=false y respectQuietHours=false.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 120 },
      scheduleHour: { type: 'integer', minimum: 0, maximum: 23 },
      scheduleMinute: { type: 'integer', minimum: 0, maximum: 59 },
      daysOfWeek: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, minItems: 1, maxItems: 7 },
      actionType: { type: 'string', enum: [...AUTOMATION_ACTION_TYPES] },
      message: { type: 'string', maxLength: 1000, description: 'Texto fijo para notify_message.' },
      prompt: {
        type: 'string',
        minLength: 5,
        maxLength: 1500,
        description: 'Instrucción encadenada para actionType="assistant_prompt" (ej. buscar noticias, crear página en Notion con fecha).',
      },
      notifyOnComplete: {
        type: 'boolean',
        description: 'Solo para assistant_prompt: si true (por defecto), envía el resumen por ntfy al terminar.',
      },
      respectQuietHours: {
        type: 'boolean',
        description: 'Si false, se ejecuta incluso durante el horario silencioso configurado.',
      },
    },
    required: ['name', 'scheduleHour', 'actionType'],
    additionalProperties: false,
  };
  readonly argsType = AutomationCreateArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  execute(args: AutomationCreateArgs, ctx: ToolContext): Promise<unknown> {
    const actionConfig: Record<string, unknown> = {};
    if (args.message !== undefined) actionConfig.message = args.message;
    if (args.prompt !== undefined) actionConfig.prompt = args.prompt;
    if (args.notifyOnComplete !== undefined) actionConfig.notifyOnComplete = args.notifyOnComplete;

    return this.automations.create(
      ctx.user,
      {
        name: args.name,
        scheduleHour: args.scheduleHour,
        scheduleMinute: args.scheduleMinute,
        daysOfWeek: args.daysOfWeek,
        actionType: args.actionType,
        actionConfig: Object.keys(actionConfig).length > 0 ? actionConfig : undefined,
        ...(args.respectQuietHours !== undefined && { respectQuietHours: args.respectQuietHours }),
      },
      'assistant',
    );
  }
}

export class AutomationUpdateArgs {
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
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  scheduleHour?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(59)
  scheduleMinute?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @IsOptional()
  @IsIn(AUTOMATION_ACTION_TYPES)
  actionType?: AutomationActionTypeValue;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;

  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  prompt?: string;

  @IsOptional()
  @IsBoolean()
  notifyOnComplete?: boolean;

  @IsOptional()
  @IsBoolean()
  respectQuietHours?: boolean;
}

@Injectable()
export class AutomationUpdateTool implements ToolDefinition<AutomationUpdateArgs> {
  readonly id = 'automation.update';
  readonly description =
    'Edita una automatización existente del usuario por UUID o currentName (nombre, horario, días, tipo, mensaje/prompt, notifyOnComplete o respectQuietHours).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 120, description: 'UUID o nombre actual de la automatización.' },
      currentName: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre actual de la automatización.' },
      name: { type: 'string', minLength: 1, maxLength: 120 },
      description: { type: 'string', maxLength: 500 },
      enabled: { type: 'boolean' },
      scheduleHour: { type: 'integer', minimum: 0, maximum: 23 },
      scheduleMinute: { type: 'integer', minimum: 0, maximum: 59 },
      daysOfWeek: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, minItems: 1, maxItems: 7 },
      actionType: { type: 'string', enum: [...AUTOMATION_ACTION_TYPES] },
      message: { type: 'string', maxLength: 1000, description: 'Texto fijo para notify_message.' },
      prompt: { type: 'string', minLength: 5, maxLength: 1500, description: 'Instrucción para actionType="assistant_prompt".' },
      notifyOnComplete: { type: 'boolean' },
      respectQuietHours: { type: 'boolean' },
    },
    additionalProperties: false,
  };
  readonly argsType = AutomationUpdateArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  async execute(args: AutomationUpdateArgs, ctx: ToolContext): Promise<unknown> {
    const existing = await resolveAutomation(this.automations, ctx.user, args.id, args.currentName);
    const hasConfigPatch =
      args.message !== undefined || args.prompt !== undefined || args.notifyOnComplete !== undefined;
    const dto: Record<string, unknown> = {};
    if (args.name !== undefined) dto.name = args.name;
    if (args.description !== undefined) dto.description = args.description;
    if (args.enabled !== undefined) dto.enabled = args.enabled;
    if (args.scheduleHour !== undefined) dto.scheduleHour = args.scheduleHour;
    if (args.scheduleMinute !== undefined) dto.scheduleMinute = args.scheduleMinute;
    if (args.daysOfWeek !== undefined) dto.daysOfWeek = args.daysOfWeek;
    if (args.actionType !== undefined) dto.actionType = args.actionType;
    if (args.respectQuietHours !== undefined) dto.respectQuietHours = args.respectQuietHours;
    if (hasConfigPatch) {
      const merged: Record<string, unknown> = { ...existing.actionConfig };
      if (args.message !== undefined) merged.message = args.message;
      if (args.prompt !== undefined) merged.prompt = args.prompt;
      if (args.notifyOnComplete !== undefined) merged.notifyOnComplete = args.notifyOnComplete;
      dto.actionConfig = merged;
    }
    if (Object.keys(dto).length === 0) {
      throw new ToolError('invalid_arguments', 'Indicá al menos un campo a actualizar en la automatización.');
    }
    return this.automations.update(ctx.user, existing.id, dto, 'assistant');
  }
}

export class AutomationToggleArgs {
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

  @IsBoolean()
  enabled!: boolean;
}

@Injectable()
export class AutomationToggleTool implements ToolDefinition<AutomationToggleArgs> {
  readonly id = 'automation.toggle';
  readonly description = 'Activa o pausa una automatización existente del usuario por UUID o nombre.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 120, description: 'UUID o nombre de la automatización.' },
      name: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre si no tenés el UUID.' },
      enabled: { type: 'boolean' },
    },
    required: ['enabled'],
    additionalProperties: false,
  };
  readonly argsType = AutomationToggleArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  async execute(args: AutomationToggleArgs, ctx: ToolContext): Promise<unknown> {
    const target = await resolveAutomation(this.automations, ctx.user, args.id, args.name);
    return this.automations.update(ctx.user, target.id, { enabled: args.enabled }, 'assistant');
  }
}

export class AutomationTargetArgs {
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

@Injectable()
export class AutomationRunNowTool implements ToolDefinition<AutomationTargetArgs> {
  readonly id = 'automation.run_now';
  readonly description = 'Ejecuta inmediatamente una automatización del usuario por UUID o nombre.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 120, description: 'UUID o nombre de la automatización.' },
      name: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre si no tenés el UUID.' },
    },
    additionalProperties: false,
  };
  readonly argsType = AutomationTargetArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  async execute(args: AutomationTargetArgs, ctx: ToolContext): Promise<unknown> {
    const target = await resolveAutomation(this.automations, ctx.user, args.id, args.name);
    return this.automations.runById(ctx.user, target.id, 'manual');
  }
}

@Injectable()
export class AutomationDeleteTool implements ToolDefinition<AutomationTargetArgs> {
  readonly id = 'automation.delete';
  readonly description = 'Elimina una automatización del usuario por UUID o nombre.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 120, description: 'UUID o nombre de la automatización.' },
      name: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre si no tenés el UUID.' },
    },
    additionalProperties: false,
  };
  readonly argsType = AutomationTargetArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  async execute(args: AutomationTargetArgs, ctx: ToolContext): Promise<unknown> {
    const target = await resolveAutomation(this.automations, ctx.user, args.id, args.name);
    await this.automations.remove(ctx.user, target.id, 'assistant');
    return { deleted: true, id: target.id };
  }
}

export class AutomationRunsArgs {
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

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;
}

@Injectable()
export class AutomationRunsTool implements ToolDefinition<AutomationRunsArgs> {
  readonly id = 'automation.runs';
  readonly description =
    'Consulta el historial reciente de ejecuciones de una automatización (estado, resumen y horarios) por UUID o nombre.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 120, description: 'UUID o nombre de la automatización.' },
      name: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre si no tenés el UUID.' },
      limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Máximo de ejecuciones (por defecto 10).' },
    },
    additionalProperties: false,
  };
  readonly argsType = AutomationRunsArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  async execute(args: AutomationRunsArgs, ctx: ToolContext): Promise<unknown> {
    const target = await resolveAutomation(this.automations, ctx.user, args.id, args.name);
    const allRuns = await this.automations.listRuns(ctx.user, target.id);
    const limit = args.limit ?? 10;
    const runs = allRuns.slice(0, limit);
    return { automationId: target.id, count: runs.length, runs };
  }
}

export const AUTOMATION_TOOLS = [
  AutomationListTool,
  AutomationRunsTool,
  AutomationCreateTool,
  AutomationUpdateTool,
  AutomationToggleTool,
  AutomationRunNowTool,
  AutomationDeleteTool,
];
