import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { HostAgentClient } from '../../integrations/agent/host-agent.client.js';
import { assertValidTool } from '../tool-registry.js';
import {
  GamingStartTool,
  GamingStopTool,
  HostAptListUpgradesTool,
  HostBackupCheckTool,
  HostBackupRunTool,
  HostRestartServiceTool,
} from './admin-tools.js';

const ADMIN: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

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

  it('all admin and gaming tools pass assertValidTool and are strictly L2 admin-only', () => {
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
    }
  });

  it('HostAgentClient sends { actionId, requestId } over Unix socket and parses response', async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'jarvis-api-agent-'));
    const socketPath = join(tmpDir, 'agent.sock');

    let receivedBody = '';
    server = http.createServer((req, res) => {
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
    await new Promise<void>((resolve) => server!.listen(socketPath, resolve));

    const client = new HostAgentClient({ hostAgentSocketPath: socketPath } as never);
    const ha = { configured: true, callService: vi.fn(async () => ({ ok: true })) };
    const config = { media: { samsungTvEntityId: 'media_player.samsung_tv' }, gamingTvHdmiSource: 'HDMI1' };

    const tool = new GamingStartTool(client, ha as never, config as never);
    const result = await tool.execute({}, { user: ADMIN, invocationId: 'inv-42', signal: new AbortController().signal });

    expect(JSON.parse(receivedBody)).toEqual({ actionId: 'gaming:start', requestId: 'inv-42' });
    expect(result).toMatchObject({ ok: true, actionId: 'gaming:start', tvSwitched: true, hdmiSource: 'HDMI1' });
    expect(ha.callService).toHaveBeenCalledWith(
      'media_player',
      'select_source',
      'media_player.samsung_tv',
      { source: 'HDMI1' },
      expect.any(AbortSignal),
    );
  });
});
