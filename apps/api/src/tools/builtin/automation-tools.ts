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
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AUTOMATION_ACTION_TYPES, type AutomationActionTypeValue } from '../../automation/dto/automation.dto.js';
import { UserAutomationsService } from '../../automation/user-automations.service.js';
import { NO_PARAMETERS, NoArguments, type ToolContext, type ToolDefinition, type ToolParametersSchema } from '../tool.types.js';

const ROLES = ['admin', 'member'] as const;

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

export class AutomationToggleArgs {
  @IsUUID()
  id!: string;

  @IsBoolean()
  enabled!: boolean;
}

@Injectable()
export class AutomationToggleTool implements ToolDefinition<AutomationToggleArgs> {
  readonly id = 'automation.toggle';
  readonly description = 'Activa o pausa una automatización existente del usuario.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      enabled: { type: 'boolean' },
    },
    required: ['id', 'enabled'],
    additionalProperties: false,
  };
  readonly argsType = AutomationToggleArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  execute(args: AutomationToggleArgs, ctx: ToolContext): Promise<unknown> {
    return this.automations.update(ctx.user, args.id, { enabled: args.enabled }, 'assistant');
  }
}

export class AutomationRunNowArgs {
  @IsUUID()
  id!: string;
}

@Injectable()
export class AutomationRunNowTool implements ToolDefinition<AutomationRunNowArgs> {
  readonly id = 'automation.run_now';
  readonly description = 'Ejecuta inmediatamente una automatización del usuario.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
    },
    required: ['id'],
    additionalProperties: false,
  };
  readonly argsType = AutomationRunNowArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  execute(args: AutomationRunNowArgs, ctx: ToolContext): Promise<unknown> {
    return this.automations.runById(ctx.user, args.id, 'manual');
  }
}

@Injectable()
export class AutomationDeleteTool implements ToolDefinition<AutomationRunNowArgs> {
  readonly id = 'automation.delete';
  readonly description = 'Elimina una automatización del usuario por su ID (usá automation.list o knowledge.navigate antes).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ROLES;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
    },
    required: ['id'],
    additionalProperties: false,
  };
  readonly argsType = AutomationRunNowArgs;

  constructor(private readonly automations: UserAutomationsService) {}

  async execute(args: AutomationRunNowArgs, ctx: ToolContext): Promise<unknown> {
    await this.automations.remove(ctx.user, args.id, 'assistant');
    return { deleted: true, id: args.id };
  }
}

export const AUTOMATION_TOOLS = [
  AutomationListTool,
  AutomationCreateTool,
  AutomationToggleTool,
  AutomationRunNowTool,
  AutomationDeleteTool,
];
