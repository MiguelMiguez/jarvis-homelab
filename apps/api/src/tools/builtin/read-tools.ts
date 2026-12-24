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

const GIB = 1024 ** 3;
const toGiB = (bytes: number): number => Math.round((bytes / GIB) * 10) / 10;

/**
 * Adds pre-computed GiB fields for LLM readability (small local models frequently miscount digits
 * in 11-12 digit raw byte integers and confuse GB with TB), while keeping all original fields intact.
 */
function formatStatusForLlm(status: SystemStatusView) {
  return {
    ...status,
    host: status.host.available
      ? {
          ...status.host,
          memory: {
            ...status.host.memory,
            totalGiB: toGiB(status.host.memory.totalBytes),
            availableGiB: toGiB(status.host.memory.availableBytes),
          },
          swap: status.host.swap
            ? {
                ...status.host.swap,
                totalGiB: toGiB(status.host.swap.totalBytes),
                usedGiB: toGiB(status.host.swap.usedBytes),
                freeGiB: toGiB(status.host.swap.freeBytes),
              }
            : status.host.swap,
        }
      : status.host,
    disks: status.disks.available
      ? {
          ...status.disks,
          items: status.disks.items.map((d) => ({
            ...d,
            totalGiB: toGiB(d.totalBytes),
            usedGiB: toGiB(d.usedBytes),
            availableGiB: toGiB(d.availableBytes),
          })),
        }
      : status.disks,
    gpu: status.gpu.available
      ? {
          ...status.gpu,
          vramTotalGiB: toGiB(status.gpu.vramTotalBytes),
          vramUsedGiB: toGiB(status.gpu.vramUsedBytes),
          vramFreeGiB: toGiB(status.gpu.vramFreeBytes),
          processes: status.gpu.processes.map((p) => ({
            ...p,
            usedVramGiB: toGiB(p.usedVramBytes),
          })),
        }
      : status.gpu,
    ollama: status.ollama.available
      ? {
          ...status.ollama,
          loadedModels: status.ollama.loadedModels.map((m) => ({
            ...m,
            sizeGiB: toGiB(m.sizeBytes),
            vramGiB: toGiB(m.vramBytes),
          })),
        }
      : status.ollama,
  };
}

/** L0: read-only server status (host, disks, SMART, GPU, temperatures, database, containers, Ollama, backups). Same data as GET /system/status, with GiB helpers for LLM accuracy. */
@Injectable()
export class HomelabStatusTool implements ToolDefinition<NoArguments> {
  readonly id = 'homelab.status';
  readonly description =
    'Estado completo del servidor: CPU, temperaturas, memoria y swap (en GiB), todos los discos con espacio en GiB y salud SMART, GPU (VRAM en GiB, temperatura, uso, consumo y procesos), base de datos, contenedores, modelos en Ollama, backups y advertencias.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly system: SystemStatusService) {}

  async execute(_args: NoArguments, context: ToolContext) {
    return formatStatusForLlm(await this.system.statusFor(context.user.role));
  }
}

export const BUILTIN_TOOLS = [ApiHealthTool, ListAiProvidersTool, MyAiUsageTool, HomelabStatusTool];
