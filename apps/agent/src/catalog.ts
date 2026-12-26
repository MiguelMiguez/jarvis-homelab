/**
 * Static allowlist of host actions (ADR-0010, ADR-0017).
 *
 * Security invariants:
 * - Every actionId maps to a fixed executable + fixed arguments (NO free parameters).
 * - Never invokes a shell (/bin/sh, bash, sh -c). Always executed via execFile(..., { shell: false }).
 * - Never includes L3 destructive actions (mkfs, wipefs, rm -rf, docker prune, firewall, user changes, real apt upgrade).
 * - Adding an action requires a code review and redeployment (intentional).
 */

export interface ActionSpec {
  readonly id: string;
  readonly description: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly timeoutMs: number;
  /**
   * Non-zero exit codes that are a valid answer, not a failure. Only for read-only queries
   * (e.g. `systemctl is-active` exits 3 for "inactive"); asserted by the catalog tests.
   */
  readonly okExitCodes?: readonly number[];
}

const SYSTEMCTL_BIN = '/usr/bin/systemctl';
const APT_GET_BIN = '/usr/bin/apt-get';
/** Never prompt (no TTY anyway): an action polkit does not allow fails immediately with "Access denied". */
const NO_ASK = '--no-ask-password';

/**
 * Services whose container may be restarted. Ids must match RESTARTABLE_SERVICES in
 * apps/api/src/tools/builtin/admin-tools.ts and `agent_restartable_containers` in
 * infra/ansible/roles/agent/defaults/main.yml (the id → container map lives ONLY there, rendered into
 * the root helper /usr/local/libexec/jarvis-restart-container). Asserted by the api test suite.
 * The api container is intentionally excluded: restarting it from an api request would
 * kill the caller and lose the approval result / audit trail.
 */
export const RESTARTABLE_SERVICE_IDS = [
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

/**
 * jarvis-agent has no docker group (ADR-0010 security review, M1): a restart starts the hardened
 * oneshot template unit jarvis-restart@<id>.service (root, empty capability set, AF_UNIX only),
 * allowed by polkit for this exact unit and verb. systemctl waits for the oneshot to finish
 * (unit TimeoutStartSec=60), so the exit code is the restart result.
 */
export const RESTART_ACTION_TIMEOUT_MS = 65_000;

const RESTART_ACTIONS: readonly ActionSpec[] = RESTARTABLE_SERVICE_IDS.map((id) => ({
  id: `restart:${id}`,
  description: `Restart the ${id} container (jarvis-restart@${id}.service)`,
  command: SYSTEMCTL_BIN,
  args: [NO_ASK, 'start', `jarvis-restart@${id}.service`],
  timeoutMs: RESTART_ACTION_TIMEOUT_MS,
}));

const STATIC_ACTIONS: readonly ActionSpec[] = [
  ...RESTART_ACTIONS,
  {
    id: 'backup:run',
    description: 'Trigger scheduled restic + pg_dump backup systemd service',
    command: SYSTEMCTL_BIN,
    args: [NO_ASK, 'start', '--no-block', 'jarvis-backup.service'],
    timeoutMs: 15_000,
  },
  {
    id: 'backup:check',
    description: 'Trigger restic repository integrity check systemd service',
    command: SYSTEMCTL_BIN,
    args: [NO_ASK, 'start', '--no-block', 'jarvis-backup-check.service'],
    timeoutMs: 15_000,
  },
  {
    id: 'apt:list-upgrades',
    description: 'Simulate apt-get upgrade to list available security/package updates (read-only simulation)',
    command: APT_GET_BIN,
    args: ['-s', 'upgrade'],
    timeoutMs: 20_000,
  },
  {
    id: 'gaming:start',
    description:
      'Enter Gaming Mode: free GPU/IO (Ollama models, GPU/IO-heavy containers), tune CPU, start Gamescope + Steam Big Picture (and on-demand Sunshine)',
    command: SYSTEMCTL_BIN,
    args: [NO_ASK, 'start', '--no-block', 'jarvis-gaming.service'],
    timeoutMs: 20_000,
  },
  {
    // --no-block: the unit's ExecStopPost restores containers/CPU tuning and may take longer than the
    // agent timeout; progress is visible through gaming:status ("deactivating" -> "inactive").
    id: 'gaming:stop',
    description: 'Exit Gaming Mode: release HDMI display & GPU and restore the containers and CPU tuning it changed',
    command: SYSTEMCTL_BIN,
    args: [NO_ASK, 'stop', '--no-block', 'jarvis-gaming.service'],
    timeoutMs: 20_000,
  },
  {
    // Read-only unit state: needs no polkit rule. Exit 3 = not active (inactive/failed/activating...).
    id: 'gaming:status',
    description: 'Read whether Gaming Mode is active (systemctl is-active, read-only)',
    command: SYSTEMCTL_BIN,
    args: [NO_ASK, 'is-active', 'jarvis-gaming.service'],
    timeoutMs: 5_000,
    okExitCodes: [0, 3],
  },
];

export const ACTION_CATALOG: ReadonlyMap<string, ActionSpec> = new Map(
  STATIC_ACTIONS.map((spec) => [spec.id, spec]),
);
