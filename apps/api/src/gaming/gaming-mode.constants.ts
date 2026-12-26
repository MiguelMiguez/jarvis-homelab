/**
 * Gaming Mode (ADR-0017) constants shared by the AI routing, tools and automation.
 */

/**
 * Containers stopped by the host while Gaming Mode is active (jarvis-gaming-prepare) and restarted
 * afterwards. Must match `gaming_stop_containers` in infra/ansible/roles/gaming/defaults/main.yml
 * (asserted by gaming-mode.constants.spec.ts). Used to silence the expected "exited" health warnings.
 */
export const GAMING_MODE_PAUSED_CONTAINERS: readonly string[] = [
  'jarvis-ai-ollama-1',
  'jarvis-ai-whisper-1',
  'jarvis-ai-piper-1',
  'jarvis-ai-openwakeword-1',
  'jarvis-cameras-frigate-1',
  'jarvis-media-jellyfin-1',
  'jarvis-media-qbittorrent-1',
];

/**
 * Answer given instead of loading the local model while Gaming Mode is active. The LLM is paused, so
 * it points to the LLM-free exit path: the Tools page (gaming.stop) + the Approvals page.
 */
export const GAMING_MODE_HOLD_MESSAGE =
  'JARVIS está en Gaming Mode: la IA local está en pausa para no afectar el juego. ' +
  'Volvé a preguntar al salir del juego (cerrando Steam en el TV), o salí de Gaming Mode desde ' +
  'Herramientas → gaming.stop y aprobalo en Aprobaciones (no necesita la IA).';

/** `systemctl is-active` states that mean the session is starting or running (model must stay unloaded). */
const ACTIVE_UNIT_STATES = new Set(['active', 'activating', 'reloading']);

export interface GamingUnitStatus {
  active: boolean;
  /** Raw `systemctl is-active` answer: active, activating, deactivating, inactive, failed, ... */
  state: string;
}

/** Parses the stdout of `systemctl is-active jarvis-gaming.service`. Unknown output = not active. */
export function parseGamingUnitStatus(stdout: string): GamingUnitStatus {
  const state = stdout.trim().split(/\s+/)[0] ?? '';
  const safeState = /^[a-z-]{1,32}$/.test(state) ? state : 'unknown';
  return { active: ACTIVE_UNIT_STATES.has(safeState), state: safeState };
}

const EXITED_CONTAINER_WARNING = /^Container (\S+) is exited$/;

/** True for the "Container X is exited" warning of a container that Gaming Mode stops on purpose. */
export function isGamingModePausedWarning(warning: string): boolean {
  const name = EXITED_CONTAINER_WARNING.exec(warning)?.[1];
  return name !== undefined && GAMING_MODE_PAUSED_CONTAINERS.includes(name);
}
