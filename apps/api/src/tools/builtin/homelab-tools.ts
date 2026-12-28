import { Inject, Injectable } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { AdguardClient } from '../../integrations/adguard/adguard.client.js';
import {
  DOCKER_READ_CLIENT,
  IntegrationUnavailableError,
  type DockerReadClient,
} from '../../integrations/docker/docker-read-client.js';
import { EndpointsHealthService } from '../../system/endpoints-health.service.js';
import { MetricsHistoryService } from '../../system/metrics-history.service.js';
import { ToolError } from '../tool-error.js';
import {
  NO_PARAMETERS,
  NoArguments,
  type ToolContext,
  type ToolDefinition,
  type ToolParametersSchema,
} from '../tool.types.js';

export class ContainerLogsArgs {
  @Matches(/^jarvis-[a-z0-9][a-z0-9_.-]{0,120}$/)
  container!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  tail?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(86_400)
  sinceSeconds?: number;
}

/** L0 (admin-only, personal): redacted logs of a jarvis-* container via docker-socket-proxy. */
@Injectable()
export class HomelabContainerLogsTool implements ToolDefinition<ContainerLogsArgs> {
  readonly id = 'homelab.container_logs';
  readonly description =
    'Lee las últimas líneas de logs (con secretos redactados) de un contenedor jarvis-* vía docker-socket-proxy (solo lectura, admin).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      container: { type: 'string', pattern: '^jarvis-[a-z0-9][a-z0-9_.-]{0,120}$', description: 'Nombre del contenedor jarvis-*.' },
      tail: { type: 'integer', minimum: 1, maximum: 200, description: 'Cantidad de líneas recientes (por defecto 80).' },
      sinceSeconds: { type: 'integer', minimum: 60, maximum: 86400, description: 'Filtrar logs de los últimos N segundos.' },
    },
    required: ['container'],
    additionalProperties: false,
  };
  readonly argsType = ContainerLogsArgs;

  constructor(@Inject(DOCKER_READ_CLIENT) private readonly docker: DockerReadClient | null) {}

  async execute(args: ContainerLogsArgs, ctx: ToolContext): Promise<unknown> {
    if (!this.docker) {
      throw new ToolError('execution_failed', 'DOCKER_PROXY_URL no está configurado.');
    }
    try {
      return await this.docker.getContainerLogs(
        args.container,
        { tail: args.tail, sinceSeconds: args.sinceSeconds },
        ctx.signal,
      );
    } catch (error) {
      throw new ToolError(
        'execution_failed',
        error instanceof IntegrationUnavailableError ? error.message : 'No se pudieron leer los logs del contenedor.',
      );
    }
  }
}

/** L0 (admin-only, personal): read-only AdGuard Home DNS statistics. */
@Injectable()
export class HomelabAdguardStatsTool implements ToolDefinition<NoArguments> {
  readonly id = 'homelab.adguard_stats';
  readonly description =
    'Estadísticas DNS de AdGuard Home (consultas, bloqueadas, porcentaje, latencia y top dominios bloqueados).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly adguard: AdguardClient) {}

  isAvailable(): boolean {
    return this.adguard.configured;
  }

  async execute(_args: NoArguments, ctx: ToolContext): Promise<unknown> {
    try {
      return await this.adguard.getStats(ctx.signal);
    } catch (error) {
      throw new ToolError(
        'execution_failed',
        error instanceof IntegrationUnavailableError ? error.message : 'AdGuard Home no está disponible.',
      );
    }
  }
}

/** L0 (personal): reachability and latency of all configured internal homelab endpoints. */
@Injectable()
export class HomelabEndpointsHealthTool implements ToolDefinition<NoArguments> {
  readonly id = 'homelab.endpoints_health';
  readonly description =
    'Verifica conectividad y latencia de los servicios internos configurados (DB, Ollama, Docker proxy, SearXNG, HA, ntfy, AdGuard, media, voz y visión).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly endpoints: EndpointsHealthService) {}

  execute(): Promise<unknown> {
    return this.endpoints.checkAll();
  }
}

export class MetricsHistoryArgs {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(336)
  hours?: number;
}

/** L0 (personal): historical host/homelab metrics and anomaly detection alerts. */
@Injectable()
export class HomelabMetricsHistoryTool implements ToolDefinition<MetricsHistoryArgs> {
  readonly id = 'homelab.metrics_history';
  readonly description =
    'Histórico liviano de métricas del servidor (CPU, RAM, discos, temperaturas, GPU y contenedores) y anomalías detectadas.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      hours: { type: 'integer', minimum: 1, maximum: 336, description: 'Ventana en horas (1 a 336; por defecto 24).' },
    },
    additionalProperties: false,
  };
  readonly argsType = MetricsHistoryArgs;

  constructor(private readonly history: MetricsHistoryService) {}

  execute(args: MetricsHistoryArgs): Promise<unknown> {
    return this.history.getHistory(args.hours ?? 24);
  }
}

export const HOMELAB_TOOLS = [
  HomelabContainerLogsTool,
  HomelabAdguardStatsTool,
  HomelabEndpointsHealthTool,
  HomelabMetricsHistoryTool,
];
