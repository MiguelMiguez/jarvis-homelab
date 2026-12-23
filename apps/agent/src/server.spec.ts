import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTION_CATALOG } from './catalog.js';
import { createAgentServer } from './server.js';

function requestUnix(
  socketPath: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const raw = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        socketPath,
        method,
        path,
        headers: raw ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) } : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            json: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
          });
        });
      },
    );
    req.on('error', reject);
    if (raw) req.write(raw);
    req.end();
  });
}

describe('jarvis-agent static catalog and Unix socket server', () => {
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

  it('static catalog never contains shells or L3 destructive commands', () => {
    const forbiddenBinaries = ['sh', 'bash', 'zsh', 'mkfs', 'wipefs', 'rm', 'dd', 'parted', 'fdisk', 'ufw'];
    for (const spec of ACTION_CATALOG.values()) {
      const bin = spec.command.split('/').pop() ?? '';
      expect(forbiddenBinaries).not.toContain(bin);
      expect(spec.args.join(' ')).not.toMatch(/prune|mkfs|wipefs|rm -rf|--force/i);
    }
  });

  it('rejects unknown actions and free parameters, and runs allowlisted actions over Unix socket', async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'jarvis-agent-test-'));
    const socketPath = join(tmpDir, 'agent.sock');

    const runner = vi.fn(async (spec, requestId: string) => ({
      ok: true,
      actionId: spec.id,
      requestId,
      exitCode: 0,
      stdout: 'restarted',
      stderr: '',
      durationMs: 12,
    }));

    server = createAgentServer(runner);
    await new Promise<void>((resolve) => server!.listen(socketPath, resolve));

    // Out-of-catalog action -> 404 (Phase 8 exit criterion)
    const unknown = await requestUnix(socketPath, 'POST', '/execute', {
      actionId: 'shell:exec',
      requestId: 'req-1',
    });
    expect(unknown.status).toBe(404);
    expect(unknown.json.error).toBe('unknown_action');

    // Free parameters -> 400
    const extraParams = await requestUnix(socketPath, 'POST', '/execute', {
      actionId: 'restart:ollama',
      requestId: 'req-2',
      args: ['--evil'],
    });
    expect(extraParams.status).toBe(400);
    expect(extraParams.json.error).toBe('forbidden_parameters');

    // Valid allowlisted action -> 200
    const valid = await requestUnix(socketPath, 'POST', '/execute', {
      actionId: 'gaming:start',
      requestId: 'req-3',
    });
    expect(valid.status).toBe(200);
    expect(valid.json).toMatchObject({ ok: true, actionId: 'gaming:start', requestId: 'req-3' });
    expect(runner).toHaveBeenCalledTimes(1);
  });
});
