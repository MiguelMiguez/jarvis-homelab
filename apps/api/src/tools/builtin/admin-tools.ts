import { Injectable, Optional } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { AppConfigService } from '../../config/app-config.service.js';
import { GamingModeStateService } from '../../gaming/gaming-mode.state.js';
import { HOST_AGENT_TIMEOUT_MS, HostAgentClient } from '../../integrations/agent/host-agent.client.js';
import { HomeAssistantClient } from '../../integrations/home-assistant/ha.client.js';
import { NtfyClient, type NtfyMessage } from '../../integrations/notify/ntfy.client.js';
import {
  NO_PARAMETERS,
  NoArguments,
  type ToolContext,
  type ToolDefinition,
  type ToolParametersSchema,
} from '../tool.types.js';

/**
 * Must match RESTARTABLE_SERVICE_IDS in apps/agent/src/catalog.ts and agent_restartable_containers in
 * infra/ansible/roles/agent/defaults/main.yml (asserted in admin-tools.spec.ts).
 * `api` is intentionally absent: restarting itself would drop the approval result and the audit trail.
 */
export const RESTARTABLE_SERVICES = [
  'ollama',
  'whisper',
  'piper',
  'openwakeword',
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
  /** Above the agent client timeout (restart waits for the jarvis-restart@ oneshot unit, up to 65 s). */
  readonly timeoutMs = HOST_AGENT_TIMEOUT_MS + 5_000;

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
 * ntfy notices of Gaming Mode (best effort): Frigate is one of the paused containers, so camera
 * detection/recording stops while gaming (ADR-0010 security review, L4).
 */
export const GAMING_CAMERAS_PAUSED_NOTICE: NtfyMessage = {
  title: 'JARVIS: Gaming Mode activo, cámaras en pausa',
  message:
    'Gaming Mode detuvo Frigate: las cámaras no detectan ni graban hasta salir de Gaming Mode (también quedan en pausa la IA local, Jellyfin y qBittorrent).',
  priority: 4,
  tags: ['video_game', 'warning'],
};

export const GAMING_CAMERAS_RESTORED_NOTICE: NtfyMessage = {
  title: 'JARVIS: Gaming Mode finalizado, cámaras restauradas',
  message:
    'Gaming Mode terminó: Frigate y los servicios pausados se están restaurando; las cámaras vuelven a detectar y grabar en unos segundos.',
  priority: 3,
  tags: ['video_camera', 'white_check_mark'],
};

/**
 * L2 (admin-only, ADR-0017): enter Gaming Mode. The host unit frees the GPU/IO (unloads Ollama, stops
 * GPU/IO-heavy containers), tunes the CPU and launches Gamescope + Steam Big Picture (+ on-demand
 * Sunshine); the TV is switched to HDMI via Home Assistant. Local LLM requests are held meanwhile.
 */
@Injectable()
export class GamingStartTool implements ToolDefinition<NoArguments> {
  readonly id = 'gaming.start';
  readonly description =
    'Activa Gaming Mode (libera la GPU deteniendo la IA local y servicios pesados, inicia Gamescope + Steam Big Picture / PCSX2 y enciende el TV en HDMI; acción L2).';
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
    private readonly gaming: GamingModeStateService,
    @Optional() private readonly ntfy?: NtfyClient,
  ) {}

  async execute(_args: NoArguments, context: ToolContext) {
    const agentResult = await this.agent.execute('gaming:start', context.invocationId, context.signal);
    // The unit is starting (--no-block): from now on the local model must stay unloaded.
    this.gaming.record(true);
    // Best effort (never awaited, never fails the tool): cameras stop recording while gaming (ADR-0010 review, L4).
    void this.ntfy?.sendBestEffort(GAMING_CAMERAS_PAUSED_NOTICE);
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

/**
 * L2 (admin-only, ADR-0017): exit Gaming Mode. The host unit's ExecStopPost restores exactly the
 * containers and CPU tuning it changed; optionally the TV goes back to GAMING_TV_RESTORE_SOURCE.
 */
@Injectable()
export class GamingStopTool implements ToolDefinition<NoArguments> {
  readonly id = 'gaming.stop';
  readonly description =
    'Cierra Gaming Mode: libera el TV y la GPU RTX 2060 y vuelve a levantar la IA local y los servicios que se habían detenido (acción L2).';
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
    private readonly gaming: GamingModeStateService,
    @Optional() private readonly ntfy?: NtfyClient,
  ) {}

  async execute(_args: NoArguments, context: ToolContext) {
    const agentResult = await this.agent.execute('gaming:stop', context.invocationId, context.signal);
    this.gaming.record(false);
    void this.ntfy?.sendBestEffort(GAMING_CAMERAS_RESTORED_NOTICE);
    const restoreSource = this.config.gamingTvRestoreSource;
    let tvRestored = false;
    if (restoreSource && this.ha.configured) {
      try {
        await this.ha.callService(
          'media_player',
          'select_source',
          this.config.media.samsungTvEntityId,
          { source: restoreSource },
          context.signal,
        );
        tvRestored = true;
      } catch {
        // Non-fatal: Gaming Mode is already stopping on the host.
      }
    }
    return { ...agentResult, tvRestored, restoreSource };
  }
}

export interface GamingStatusResult {
  active: boolean;
  /** Raw systemd state of jarvis-gaming.service (active, activating, deactivating, inactive, failed...). */
  state: string;
}

/** L0 read (admin-only, ADR-0017): is Gaming Mode active? `systemctl is-active` through jarvis-agent. */
@Injectable()
export class GamingStatusTool implements ToolDefinition<NoArguments, GamingStatusResult> {
  readonly id = 'gaming.status';
  readonly description = 'Indica si Gaming Mode está activo en el servidor (solo lectura).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly gaming: GamingModeStateService) {}

  async execute(_args: NoArguments, context: ToolContext): Promise<GamingStatusResult> {
    const { active, state } = await this.gaming.fetchStatus(context.invocationId, context.signal);
    return { active, state };
  }
}

export const ADMIN_TOOLS = [
  HostRestartServiceTool,
  HostBackupRunTool,
  HostBackupCheckTool,
  HostAptListUpgradesTool,
  GamingStartTool,
  GamingStopTool,
  GamingStatusTool,
];
