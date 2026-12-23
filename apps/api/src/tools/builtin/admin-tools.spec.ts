import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import {
  HOST_AGENT_MAX_RESPONSE_BYTES,
  HOST_AGENT_STDERR_EXCERPT_CHARS,
  HostAgentClient,
} from '../../integrations/agent/host-agent.client.js';
import { ToolError } from '../tool-error.js';
import { assertValidTool } from '../tool-registry.js';
import {
  GamingStartTool,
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
function agentRestartableContainers(): { id: string; container: string }[] {
  const catalogPath = join(dirname(fileURLToPath(import.meta.url)), '../../../../agent/src/catalog.ts');
  const source = readFileSync(catalogPath, 'utf8');
  const block = /export const RESTARTABLE_CONTAINERS = \[([\s\S]*?)\] as const;/.exec(source)?.[1] ?? '';
  return [...block.matchAll(/\{ id: '([a-z0-9-]+)', container: '([a-z0-9-]+)' \}/g)].map((m) => ({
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

    const tools = [
      new HostRestartServiceTool(agent),
      new HostBackupRunTool(agent),
      new HostBackupCheckTool(agent),
      new HostAptListUpgradesTool(agent),
      new GamingStartTool(agent, ha as never, config as never),
      new GamingStopTool(agent),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.riskLevel).toBe('L2');
      expect(tool.requiredRoles).toEqual(['admin']);
      // Host/gaming tools must never be offered to cloud LLMs (ADR-0007).
      expect(tool.personal).toBe(true);
    }
  });

  it('restartable services match the jarvis-agent catalog exactly and never include the api itself', () => {
    const agentContainers = agentRestartableContainers();
    expect(agentContainers.length).toBeGreaterThan(0);
    expect([...RESTARTABLE_SERVICES].sort()).toEqual(agentContainers.map((c) => c.id).sort());
    expect(RESTARTABLE_SERVICES).not.toContain('api');
    expect(agentContainers.map((c) => c.container)).not.toContain('jarvis-core-api-1');
    expect(new HostRestartServiceTool({} as never).parameters.properties.service).toMatchObject({
      enum: [...RESTARTABLE_SERVICES],
    });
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

      const tool = new GamingStartTool(client, ha as never, config as never);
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

    const tool = new GamingStopTool(new HostAgentClient({ hostAgentSocketPath: socketPath } as never));
    await expect(tool.execute({}, context())).rejects.toMatchObject({ code: 'execution_failed' });
  });
});
