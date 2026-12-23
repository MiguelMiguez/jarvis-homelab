import { Injectable } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { AppConfigService } from '../../config/app-config.service.js';
import { HostAgentClient } from '../../integrations/agent/host-agent.client.js';
import { HomeAssistantClient } from '../../integrations/home-assistant/ha.client.js';
import {
  NO_PARAMETERS,
  NoArguments,
  type ToolContext,
  type ToolDefinition,
  type ToolParametersSchema,
} from '../tool.types.js';

/**
 * Must match RESTARTABLE_CONTAINERS ids in apps/agent/src/catalog.ts (asserted in admin-tools.spec.ts).
 * `api` is intentionally absent: restarting itself would drop the approval result and the audit trail.
 */
export const RESTARTABLE_SERVICES = [
  'ollama',
  'whisper',
  'piper',
  'searxng',
  'homeassistant',
  'ntfy',
  'jellyfin',
  'radarr',
  'sonarr',
  'prowlarr',
  'qbittorrent',
] as const;

export type RestartableService = (typeof RESTARTABLE_SERVICES)[number];

export class HostRestartServiceArgs {
  @IsIn(RESTARTABLE_SERVICES)
  service!: RestartableService;
}

/**
 * L2 (admin-only, requires human signed approval + step-up auth):
 * Restart one explicitly allowlisted homelab container via jarvis-agent.
 */
@Injectable()
export class HostRestartServiceTool implements ToolDefinition<HostRestartServiceArgs> {
  readonly id = 'host.restart_service';
  readonly description =
    'Reinicia un contenedor permitido del homelab vía jarvis-agent (acción L2: requiere aprobación humana del administrador).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L2' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      service: {
        type: 'string',
        enum: [...RESTARTABLE_SERVICES],
        description: 'Servicio permitido a reiniciar.',
      },
    },
    required: ['service'],
    additionalProperties: false,
  };
  readonly argsType = HostRestartServiceArgs;
  readonly timeoutMs = 35_000;

  constructor(private readonly agent: HostAgentClient) {}

  execute(args: HostRestartServiceArgs, context: ToolContext) {
    return this.agent.execute(`restart:${args.service}`, context.invocationId, context.signal);
  }
}

/** L2 (admin-only): trigger restic + pg_dump backup systemd service via jarvis-agent. */
@Injectable()
export class HostBackupRunTool implements ToolDefinition<NoArguments> {
  readonly id = 'host.backup_run';
  readonly description = 'Dispara un backup manual restic + pg_dump en el servidor (acción L2: requiere aprobación).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L2' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly agent: HostAgentClient) {}

  execute(_args: NoArguments, context: ToolContext) {
    return this.agent.execute('backup:run', context.invocationId, context.signal);
  }
}

/** L2 (admin-only): trigger restic integrity check via jarvis-agent. */
@Injectable()
export class HostBackupCheckTool implements ToolDefinition<NoArguments> {
  readonly id = 'host.backup_check';
  readonly description = 'Ejecuta verificación de integridad del repositorio restic (acción L2: requiere aprobación).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L2' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly agent: HostAgentClient) {}

  execute(_args: NoArguments, context: ToolContext) {
    return this.agent.execute('backup:check', context.invocationId, context.signal);
  }
}

/** L2 (admin-only): simulate apt-get upgrade (read-only simulation) via jarvis-agent. */
@Injectable()
export class HostAptListUpgradesTool implements ToolDefinition<NoArguments> {
  readonly id = 'host.apt_list_upgrades';
  readonly description =
    'Lista actualizaciones pendientes de Ubuntu en modo simulación (apt-get -s upgrade, nunca instala; acción L2).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L2' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly agent: HostAgentClient) {}

  execute(_args: NoArguments, context: ToolContext) {
    return this.agent.execute('apt:list-upgrades', context.invocationId, context.signal);
  }
}

/**
 * L2 (admin-only, ADR-0017): enter Gaming Mode (unloads Ollama, launches Gamescope + Steam Big Picture
 * + on-demand Sunshine, and optionally switches the Samsung TV to HDMI via Home Assistant).
 */
@Injectable()
export class GamingStartTool implements ToolDefinition<NoArguments> {
  readonly id = 'gaming.start';
  readonly description =
    'Activa Gaming Mode (descarga Ollama de la GPU, inicia Gamescope + Steam Big Picture / PCSX2 y enciende el TV en HDMI; acción L2).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L2' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;
  readonly timeoutMs = 30_000;

  constructor(
    private readonly agent: HostAgentClient,
    private readonly ha: HomeAssistantClient,
    private readonly config: AppConfigService,
  ) {}

  async execute(_args: NoArguments, context: ToolContext) {
    const agentResult = await this.agent.execute('gaming:start', context.invocationId, context.signal);
    let tvSwitched = false;
    if (this.ha.configured) {
      try {
        const tv = this.config.media.samsungTvEntityId;
        await this.ha.callService('media_player', 'turn_on', tv, undefined, context.signal);
        await this.ha.callService(
          'media_player',
          'select_source',
          tv,
          { source: this.config.gamingTvHdmiSource },
          context.signal,
        );
        tvSwitched = true;
      } catch {
        // Non-fatal: Gaming Mode already started on host.
      }
    }
    return { ...agentResult, tvSwitched, hdmiSource: this.config.gamingTvHdmiSource };
  }
}

/** L2 (admin-only, ADR-0017): exit Gaming Mode and release GPU/HDMI back to local AI services. */
@Injectable()
export class GamingStopTool implements ToolDefinition<NoArguments> {
  readonly id = 'gaming.stop';
  readonly description =
    'Cierra Gaming Mode y libera la GPU RTX 2060 para volver a usar los modelos de IA local (acción L2).';
  readonly category = 'write' as const;
  readonly riskLevel = 'L2' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly agent: HostAgentClient) {}

  execute(_args: NoArguments, context: ToolContext) {
    return this.agent.execute('gaming:stop', context.invocationId, context.signal);
  }
}

export const ADMIN_TOOLS = [
  HostRestartServiceTool,
  HostBackupRunTool,
  HostBackupCheckTool,
  HostAptListUpgradesTool,
  GamingStartTool,
  GamingStopTool,
];
