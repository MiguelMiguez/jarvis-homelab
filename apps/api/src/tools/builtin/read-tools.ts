import { Injectable } from '@nestjs/common';
import { IsOptional, IsString, Matches } from 'class-validator';
import { LlmRouter } from '../../ai/llm-router.js';
import { UsageService, currentMonth } from '../../ai/usage.service.js';
import { HealthService } from '../../system/health.service.js';
import { SystemStatusService, type SystemStatusView } from '../../system/system-status.service.js';
import {
  NO_PARAMETERS,
  NoArguments,
  type ToolContext,
  type ToolDefinition,
  type ToolParametersSchema,
} from '../tool.types.js';

/** L0: API uptime and database reachability. No host data (that is SystemModule's status, later). */
@Injectable()
export class ApiHealthTool implements ToolDefinition<NoArguments> {
  readonly id = 'system.api_health';
  readonly description = 'Estado de la API de JARVIS: tiempo activo y si la base de datos responde.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly health: HealthService) {}

  async execute(): Promise<{ status: string; database: string; uptimeSeconds: number }> {
    const readiness = await this.health.readiness();
    return {
      status: readiness.status,
      database: readiness.checks.database,
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
}

/** L0: enabled AI providers and their default models (never keys or URLs). */
@Injectable()
export class ListAiProvidersTool implements ToolDefinition<NoArguments> {
  readonly id = 'ai.list_providers';
  readonly description = 'Proveedores de IA habilitados, si son locales o en la nube, y su modelo por defecto.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly router: LlmRouter) {}

  execute(): Promise<{ id: string; locality: string; defaultModel: string; isDefault: boolean }[]> {
    return Promise.resolve(
      this.router.list().map((p) => ({
        id: p.id,
        locality: p.locality,
        defaultModel: p.defaultModel,
        isDefault: p.id === this.router.defaultProviderId,
      })),
    );
  }
}

export class MyUsageArgs {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month?: string;
}

/** L0: the caller's own AI usage for a month (only their rows, whatever their role). */
@Injectable()
export class MyAiUsageTool implements ToolDefinition<MyUsageArgs> {
  readonly id = 'ai.my_usage';
  readonly description = 'Uso de IA del usuario actual en un mes: pedidos, tokens y costo en USD.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      month: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'Mes UTC YYYY-MM; por defecto el actual' },
    },
    additionalProperties: false,
  };
  readonly argsType = MyUsageArgs;

  constructor(private readonly usage: UsageService) {}

  async execute(args: MyUsageArgs, context: ToolContext) {
    const month = args.month ?? currentMonth();
    return { month, ...(await this.usage.userTotals(context.user.id, month)) };
  }
}

/** L0: read-only server status (host, disks, SMART, GPU, temperatures, database, containers, Ollama, backups). Same data as GET /system/status. */
@Injectable()
export class HomelabStatusTool implements ToolDefinition<NoArguments> {
  readonly id = 'homelab.status';
  readonly description =
    'Estado completo del servidor: CPU, temperaturas, memoria y swap, todos los discos con espacio libre y salud SMART, GPU (VRAM, temperatura, uso, consumo y procesos), base de datos, contenedores, modelos en Ollama, backups y advertencias.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly system: SystemStatusService) {}

  execute(_args: NoArguments, context: ToolContext): Promise<SystemStatusView> {
    return this.system.statusFor(context.user.role);
  }
}

export const BUILTIN_TOOLS = [ApiHealthTool, ListAiProvidersTool, MyAiUsageTool, HomelabStatusTool];
