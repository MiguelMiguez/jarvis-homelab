import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { GamingModeStateService } from '../../gaming/gaming-mode.state.js';
import {
  HOST_AGENT_MAX_RESPONSE_BYTES,
  HOST_AGENT_STDERR_EXCERPT_CHARS,
  HOST_AGENT_TIMEOUT_MS,
  HostAgentClient,
} from '../../integrations/agent/host-agent.client.js';
import { ToolError } from '../tool-error.js';
import { assertValidTool } from '../tool-registry.js';
import {
  GAMING_CAMERAS_PAUSED_NOTICE,
  GAMING_CAMERAS_RESTORED_NOTICE,
  GamingStartTool,
  GamingStatusTool,
  GamingStopTool,
  HostAptListUpgradesTool,
  HostBackupCheckTool,
  HostBackupRunTool,
  HostRestartServiceTool,
  RESTARTABLE_SERVICES,
} from './admin-tools.js';

const ADMIN: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

// Unix domain sockets on a filesystem path are not available on Windows.
const SKIP_UNIX_SOCKET = process.platform === 'win32';

/**
 * apps/agent is a separate package outside this tsconfig's rootDir, so its catalog cannot be imported.
 * Parse the source instead: the API enum and the agent allowlist must stay identical.
 */
function agentRestartableIds(): string[] {
  const catalogPath = join(dirname(fileURLToPath(import.meta.url)), '../../../../agent/src/catalog.ts');
  const source = readFileSync(catalogPath, 'utf8');
  const block = /export const RESTARTABLE_SERVICE_IDS = \[([\s\S]*?)\] as const;/.exec(source)?.[1] ?? '';
  return [...block.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]!);
}

/** Ansible defaults of the agent role, read as text (single source of the id -> container map). */
function agentRoleDefaults(): string {
  return readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../../../../infra/ansible/roles/agent/defaults/main.yml'),
    'utf8',
  );
}

function ansibleRestartableContainers(): { id: string; container: string }[] {
  const block = /^agent_restartable_containers:\n((?: {2}- .+\n)+)/m.exec(agentRoleDefaults())?.[1] ?? '';
  return [...block.matchAll(/\{ id: ([a-z0-9]+), container: ([a-z0-9-]+) \}/g)].map((m) => ({
    id: m[1]!,
    container: m[2]!,
  }));
}

describe('L2 admin & Gaming Mode tools + HostAgentClient', () => {
  let tmpDir: string | undefined;
  let server: http.Server | undefined;

  afterEach(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    server = undefined;
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  async function listenOnSocket(handler: http.RequestListener): Promise<string> {
    tmpDir = mkdtempSync(join(tmpdir(), 'jarvis-api-agent-'));
    const socketPath = join(tmpDir, 'agent.sock');
    server = http.createServer(handler);
    await new Promise<void>((resolve) => server!.listen(socketPath, resolve));
    return socketPath;
  }

  function context() {
    return { user: ADMIN, invocationId: 'inv-42', signal: new AbortController().signal };
  }

  it('all admin and gaming tools pass assertValidTool, are strictly L2 admin-only and personal', () => {
    const agent = new HostAgentClient({ hostAgentSocketPath: null } as never);
    const ha = { configured: false, callService: vi.fn() };
    const config = { media: { samsungTvEntityId: 'media_player.samsung_tv' }, gamingTvHdmiSource: 'HDMI1' };
    const state = new GamingModeStateService(agent);

    const tools = [
      new HostRestartServiceTool(agent),
      new HostBackupRunTool(agent),
      new HostBackupCheckTool(agent),
      new HostAptListUpgradesTool(agent),
      new GamingStartTool(agent, ha as never, config as never, state),
      new GamingStopTool(agent, ha as never, config as never, state),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.riskLevel).toBe('L2');
      expect(tool.requiredRoles).toEqual(['admin']);
      // Host/gaming tools must never be offered to cloud LLMs (ADR-0007).
      expect(tool.personal).toBe(true);
    }
  });

  it('gaming.status is a read-only L0 tool, admin-only and personal (runs without approval)', () => {
    const tool = new GamingStatusTool(new GamingModeStateService(new HostAgentClient({ hostAgentSocketPath: null } as never)));
    expect(() => assertValidTool(tool)).not.toThrow();
    expect(tool).toMatchObject({ id: 'gaming.status', category: 'read', riskLevel: 'L0', personal: true });
    expect(tool.requiredRoles).toEqual(['admin']);
  });

  it('gaming.status reports inactive (systemctl exit 3 answered as ok) and updates the shared state', async () => {
    const agent = {
      configured: true,
      execute: vi.fn(async () => ({
        ok: true,
        actionId: 'gaming:status',
        requestId: 'inv-42',
        exitCode: 3,
        stdout: 'inactive\n',
        stderr: '',
        durationMs: 3,
      })),
    };
    const state = new GamingModeStateService(agent as never);
    state.record(true);

    await expect(new GamingStatusTool(state).execute({}, context())).resolves.toEqual({ active: false, state: 'inactive' });
    expect(agent.execute).toHaveBeenCalledWith('gaming:status', 'inv-42', expect.any(AbortSignal));
    await expect(state.isActive()).resolves.toBe(false);
  });

  it('gaming.start / gaming.stop record the Gaming Mode state; stop restores the TV source only if configured', async () => {
    const agent = {
      configured: true,
      execute: vi.fn(async (actionId: string) => ({
        ok: true,
        actionId,
        requestId: 'inv-42',
        exitCode: 0,
        stdout: '',
        stderr: '',
        durationMs: 3,
      })),
    };
    const ha = { configured: true, callService: vi.fn(async () => ({ ok: true })) };
    const state = new GamingModeStateService(agent as never);
    const base = { media: { samsungTvEntityId: 'media_player.samsung_tv' }, gamingTvHdmiSource: 'HDMI1' };

    await new GamingStartTool(agent as never, ha as never, base as never, state).execute({}, context());
    await expect(state.isActive()).resolves.toBe(true);

    ha.callService.mockClear();
    const noRestore = { ...base, gamingTvRestoreSource: null };
    await expect(
      new GamingStopTool(agent as never, ha as never, noRestore as never, state).execute({}, context()),
    ).resolves.toMatchObject({ ok: true, actionId: 'gaming:stop', tvRestored: false, restoreSource: null });
    expect(ha.callService).not.toHaveBeenCalled();
    await expect(state.isActive()).resolves.toBe(false);

    const withRestore = { ...base, gamingTvRestoreSource: 'TV' };
    await expect(
      new GamingStopTool(agent as never, ha as never, withRestore as never, state).execute({}, context()),
    ).resolves.toMatchObject({ tvRestored: true, restoreSource: 'TV' });
    expect(ha.callService).toHaveBeenCalledWith(
      'media_player',
      'select_source',
      'media_player.samsung_tv',
      { source: 'TV' },
      expect.any(AbortSignal),
    );
  });

  it('a failed gaming.start does not mark Gaming Mode as active', async () => {
    const agent = { configured: true, execute: vi.fn(async () => Promise.reject(new Error('Access denied'))) };
    const state = new GamingModeStateService(agent as never);
    const config = { media: { samsungTvEntityId: 'media_player.samsung_tv' }, gamingTvHdmiSource: 'HDMI1' };
    state.record(false);

    await expect(
      new GamingStartTool(agent as never, { configured: false } as never, config as never, state).execute({}, context()),
    ).rejects.toThrow('Access denied');
    await expect(state.isActive()).resolves.toBe(false);
  });

  it('restartable services match the agent catalog, the Ansible helper allowlist and its polkit units', () => {
    const agentIds = agentRestartableIds();
    const ansible = ansibleRestartableContainers();
    expect(agentIds.length).toBeGreaterThan(0);
    expect([...RESTARTABLE_SERVICES].sort()).toEqual([...agentIds].sort());
    expect(ansible.map((c) => c.id).sort()).toEqual([...agentIds].sort());
    expect(RESTARTABLE_SERVICES).not.toContain('api');
    expect(ansible.map((c) => c.container)).not.toContain('jarvis-core-api-1');
    for (const { id, container } of ansible) {
      expect(container).toMatch(/^jarvis-(ai|home|notify|media)-[a-z0-9-]+-1$/);
      expect(container).toContain(`-${id}-`);
    }
    // The polkit rule template derives exactly one jarvis-restart@<id>.service per Ansible entry (start only).
    const rule = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../../../../infra/ansible/roles/agent/templates/50-jarvis-agent.rules.j2'),
      'utf8',
    );
    expect(rule).toContain("{% for entry in agent_restartable_containers %}");
    expect(rule).toMatch(/\('jarvis-restart@' ~ entry\.id ~ '\.service'\) \| to_json \}\}: \["start"\]/);
    expect(new HostRestartServiceTool({} as never).parameters.properties.service).toMatchObject({
      enum: [...RESTARTABLE_SERVICES],
    });
  });

  it('waits longer than the agent restart action (65 s) at every layer', () => {
    const tool = new HostRestartServiceTool({} as never);
    expect(HOST_AGENT_TIMEOUT_MS).toBeGreaterThan(65_000);
    expect(tool.timeoutMs).toBeGreaterThan(HOST_AGENT_TIMEOUT_MS);
    expect(() => assertValidTool(tool)).not.toThrow();
  });

  it('gaming.start / gaming.stop send best-effort ntfy notices about the paused / restored cameras', async () => {
    const agent = {
      configured: true,
      execute: vi.fn(async (actionId: string) => ({
        ok: true,
        actionId,
        requestId: 'inv-42',
        exitCode: 0,
        stdout: '',
        stderr: '',
        durationMs: 3,
      })),
    };
    // A failing notification never fails the tool.
    const ntfy = { sendBestEffort: vi.fn(async () => false) };
    const config = { media: { samsungTvEntityId: 'media_player.samsung_tv' }, gamingTvHdmiSource: 'HDMI1', gamingTvRestoreSource: null };
    const state = new GamingModeStateService(agent as never);

    await expect(
      new GamingStartTool(agent as never, { configured: false } as never, config as never, state, ntfy as never).execute({}, context()),
    ).resolves.toMatchObject({ ok: true });
    expect(ntfy.sendBestEffort).toHaveBeenLastCalledWith(GAMING_CAMERAS_PAUSED_NOTICE);
    expect(GAMING_CAMERAS_PAUSED_NOTICE.message).toMatch(/Frigate/);
    expect(GAMING_CAMERAS_PAUSED_NOTICE.title).toMatch(/cámaras en pausa/);

    await expect(
      new GamingStopTool(agent as never, { configured: false } as never, config as never, state, ntfy as never).execute({}, context()),
    ).resolves.toMatchObject({ ok: true });
    expect(ntfy.sendBestEffort).toHaveBeenLastCalledWith(GAMING_CAMERAS_RESTORED_NOTICE);
    expect(GAMING_CAMERAS_RESTORED_NOTICE.title).toMatch(/restauradas/);

    // Without ntfy configured/injected the tools still work.
    await expect(
      new GamingStopTool(agent as never, { configured: false } as never, config as never, state).execute({}, context()),
    ).resolves.toMatchObject({ ok: true });
  });

  it('rejects with timeout when the signal is already aborted (no connection attempted)', async () => {
    const client = new HostAgentClient({ hostAgentSocketPath: '/run/jarvis-agent/agent.sock' } as never);
    const controller = new AbortController();
    controller.abort();
    await expect(client.execute('backup:run', 'inv-1', controller.signal)).rejects.toMatchObject({
      code: 'timeout',
    });
  });

  it.skipIf(SKIP_UNIX_SOCKET)(
    'HostAgentClient sends { actionId, requestId } over Unix socket and parses response',
    async () => {
      let receivedBody = '';
      const socketPath = await listenOnSocket((req, res) => {
        req.on('data', (c: Buffer) => (receivedBody += c.toString('utf8')));
        req.on('end', () => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              actionId: 'gaming:start',
              requestId: 'inv-42',
              exitCode: 0,
              stdout: '',
              stderr: '',
              durationMs: 5,
            }),
          );
        });
      });

      const client = new HostAgentClient({ hostAgentSocketPath: socketPath } as never);
      const ha = { configured: true, callService: vi.fn(async () => ({ ok: true })) };
      const config = { media: { samsungTvEntityId: 'media_player.samsung_tv' }, gamingTvHdmiSource: 'HDMI1' };

      const tool = new GamingStartTool(client, ha as never, config as never, new GamingModeStateService(client));
      const result = await tool.execute({}, context());

      expect(JSON.parse(receivedBody)).toEqual({ actionId: 'gaming:start', requestId: 'inv-42' });
      expect(result).toMatchObject({ ok: true, actionId: 'gaming:start', tvSwitched: true, hdmiSource: 'HDMI1' });
      expect(ha.callService).toHaveBeenCalledWith(
        'media_player',
        'select_source',
        'media_player.samsung_tv',
        { source: 'HDMI1' },
        expect.any(AbortSignal),
      );
    },
  );

  it.skipIf(SKIP_UNIX_SOCKET)(
    'maps HTTP 500 with an ExecutionResult to execution_failed with exitCode and truncated stderr',
    async () => {
      const longStderr = `Failed to start jarvis-backup.service: Access denied. ${'x'.repeat(2_000)}`;
      const socketPath = await listenOnSocket((_req, res) => {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            actionId: 'backup:run',
            requestId: 'inv-42',
            exitCode: 4,
            stdout: '',
            stderr: longStderr,
            durationMs: 30,
          }),
        );
      });

      const tool = new HostBackupRunTool(new HostAgentClient({ hostAgentSocketPath: socketPath } as never));
      const error = await tool.execute({}, context()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ToolError);
      const toolError = error as ToolError;
      expect(toolError.code).toBe('execution_failed');
      expect(toolError.message).toContain('backup:run');
      expect(toolError.details?.[0]).toBe('exitCode: 4');
      const stderrDetail = toolError.details?.[1] ?? '';
      expect(stderrDetail.startsWith('stderr: Failed to start jarvis-backup.service: Access denied.')).toBe(true);
      expect(stderrDetail.length).toBeLessThanOrEqual('stderr: '.length + HOST_AGENT_STDERR_EXCERPT_CHARS + 1);
    },
  );

  it.skipIf(SKIP_UNIX_SOCKET)('rejects oversized agent responses instead of buffering them', async () => {
    const socketPath = await listenOnSocket((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, stdout: 'y'.repeat(HOST_AGENT_MAX_RESPONSE_BYTES + 1) }));
    });

    const tool = new HostAptListUpgradesTool(new HostAgentClient({ hostAgentSocketPath: socketPath } as never));
    await expect(tool.execute({}, context())).rejects.toMatchObject({
      code: 'execution_failed',
      message: 'Respuesta demasiado grande del agente de host.',
    });
  });

  it.skipIf(SKIP_UNIX_SOCKET)('rejects a 200 response that is not an ExecutionResult', async () => {
    const socketPath = await listenOnSocket((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    const client = new HostAgentClient({ hostAgentSocketPath: socketPath } as never);
    const config = { media: { samsungTvEntityId: 'media_player.samsung_tv' }, gamingTvRestoreSource: null };
    const tool = new GamingStopTool(client, { configured: false } as never, config as never, new GamingModeStateService(client));
    await expect(tool.execute({}, context())).rejects.toMatchObject({ code: 'execution_failed' });
  });
});
