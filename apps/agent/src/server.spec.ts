import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTION_CATALOG, RESTART_ACTION_TIMEOUT_MS, RESTARTABLE_SERVICE_IDS, type ActionSpec } from './catalog.js';
import type { ExecutionResult } from './executor.js';
import { createAgentServer, lockKeyFor, MAX_INFLIGHT, type AuditRecord } from './server.js';

type Target = { socketPath: string } | { host: string; port: number };

function request(
  target: Target,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const raw = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        ...target,
        method,
        path,
        agent: false,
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

function okResult(spec: ActionSpec, requestId: string, stdout = ''): ExecutionResult {
  return { ok: true, actionId: spec.id, requestId, exitCode: 0, stdout, stderr: '', durationMs: 12 };
}

/** Ansible defaults of the agent role (YAML read as text, like the api parity test). */
function agentRoleDefaults(): string {
  const path = join(dirname(fileURLToPath(import.meta.url)), '../../../infra/ansible/roles/agent/defaults/main.yml');
  return readFileSync(path, 'utf8');
}

/** `agent_polkit_unit_verbs` (static units) + the jarvis-restart@<id>.service units the template adds. */
function polkitUnitVerbs(): Map<string, string[]> {
  const yaml = agentRoleDefaults();
  const block = /^agent_polkit_unit_verbs:\n((?: {2}.+\n)+)/m.exec(yaml)?.[1] ?? '';
  const map = new Map<string, string[]>();
  for (const m of block.matchAll(/^ {2}([a-z0-9@.-]+): \[([a-z, -]*)\]$/gm)) {
    map.set(m[1]!, m[2]!.split(',').map((v) => v.trim()).filter(Boolean));
  }
  const restartBlock = /^agent_restartable_containers:\n((?: {2}- .+\n)+)/m.exec(yaml)?.[1] ?? '';
  for (const m of restartBlock.matchAll(/\{ id: ([a-z0-9]+), container: [a-z0-9-]+ \}/g)) {
    map.set(`jarvis-restart@${m[1]!}.service`, ['start']);
  }
  return map;
}

describe('jarvis-agent static catalog and Unix socket server', () => {
  let tmpDir: string | undefined;
  let server: http.Server | undefined;

  afterEach(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    server = undefined;
    vi.restoreAllMocks();
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  async function listenTcp(srv: http.Server): Promise<Target> {
    server = srv;
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    return { host: '127.0.0.1', port: (srv.address() as AddressInfo).port };
  }

  it('static catalog never contains shells, docker or L3 destructive commands', () => {
    const forbiddenBinaries = ['sh', 'bash', 'zsh', 'mkfs', 'wipefs', 'rm', 'dd', 'parted', 'fdisk', 'ufw', 'docker'];
    for (const spec of ACTION_CATALOG.values()) {
      const bin = spec.command.split('/').pop() ?? '';
      expect(forbiddenBinaries).not.toContain(bin);
      expect(spec.args.join(' ')).not.toMatch(/prune|mkfs|wipefs|rm -rf|--force/i);
    }
  });

  it('restarts go through the hardened jarvis-restart@ unit and never target the api itself', () => {
    expect(ACTION_CATALOG.has('restart:api')).toBe(false);
    expect(RESTARTABLE_SERVICE_IDS).not.toContain('api');
    for (const spec of ACTION_CATALOG.values()) {
      expect(spec.args.join(' ')).not.toMatch(/jarvis-core-api-1|jarvis-restart@api\b/);
    }
    expect(ACTION_CATALOG.get('restart:qbittorrent')).toMatchObject({
      command: '/usr/bin/systemctl',
      args: ['--no-ask-password', 'start', 'jarvis-restart@qbittorrent.service'],
      timeoutMs: RESTART_ACTION_TIMEOUT_MS,
    });
    // The unit's TimeoutStartSec is 60 s: systemctl must be allowed to wait a bit longer.
    expect(RESTART_ACTION_TIMEOUT_MS).toBeGreaterThan(60_000);
  });

  it('every systemctl action is --no-ask-password and only uses units/verbs allowed by the polkit map', () => {
    const unitVerbs = polkitUnitVerbs();
    expect(unitVerbs.get('jarvis-gaming.service')).toEqual(['start', 'stop']);
    expect(unitVerbs.get('jarvis-backup.service')).toEqual(['start']);
    expect(unitVerbs.get('jarvis-restart@ollama.service')).toEqual(['start']);

    const systemctl = [...ACTION_CATALOG.values()].filter((s) => s.command.endsWith('/systemctl'));
    expect(systemctl.length).toBe(ACTION_CATALOG.size - 1); // all but apt:list-upgrades
    const used = new Set<string>();
    for (const spec of systemctl) {
      expect(spec.args[0]).toBe('--no-ask-password');
      const verb = spec.args[1] ?? '';
      const unit = spec.args[spec.args.length - 1] ?? '';
      // is-active only reads unit properties over D-Bus: no polkit action involved.
      if (verb === 'is-active') continue;
      expect(unitVerbs.get(unit), `${spec.id} -> ${unit}`).toContain(verb);
      used.add(`${unit} ${verb}`);
    }
    // ...and the polkit map grants nothing the catalog does not use.
    const granted = [...unitVerbs].flatMap(([unit, verbs]) => verbs.map((v) => `${unit} ${v}`));
    expect(granted.sort()).toEqual([...used].sort());
  });

  it('only read-only queries may tolerate non-zero exit codes', () => {
    for (const spec of ACTION_CATALOG.values()) {
      if (!spec.okExitCodes) continue;
      expect(spec.command).toBe('/usr/bin/systemctl');
      expect(spec.args[1]).toBe('is-active');
      expect(spec.okExitCodes).toContain(0);
    }
  });

  it('gaming:status reads the unit state without polkit and treats "inactive" (exit 3) as an answer', () => {
    expect(ACTION_CATALOG.get('gaming:status')).toMatchObject({
      command: '/usr/bin/systemctl',
      args: ['--no-ask-password', 'is-active', 'jarvis-gaming.service'],
      okExitCodes: [0, 3],
    });
    // start/stop never wait for the root helpers (prepare/restore can outlast the agent timeout).
    expect(ACTION_CATALOG.get('gaming:start')?.args).toEqual(['--no-ask-password', 'start', '--no-block', 'jarvis-gaming.service']);
    expect(ACTION_CATALOG.get('gaming:stop')?.args).toEqual(['--no-ask-password', 'stop', '--no-block', 'jarvis-gaming.service']);
  });

  it('gaming start/stop share one lock; every other action (gaming:status included) locks on its id', () => {
    expect(lockKeyFor('gaming:start')).toBe(lockKeyFor('gaming:stop'));
    expect(lockKeyFor('gaming:status')).not.toBe(lockKeyFor('gaming:start'));
    expect(lockKeyFor('restart:ollama')).toBe('restart:ollama');
    expect(lockKeyFor('restart:ollama')).not.toBe(lockKeyFor('restart:whisper'));
  });

  // Unix domain sockets on a filesystem path are not available on Windows.
  it.skipIf(process.platform === 'win32')(
    'rejects unknown actions and free parameters, and runs allowlisted actions over Unix socket',
    async () => {
      tmpDir = mkdtempSync(join(tmpdir(), 'jarvis-agent-test-'));
      const socketPath = join(tmpDir, 'agent.sock');

      const runner = vi.fn(async (spec: ActionSpec, requestId: string) => okResult(spec, requestId, 'restarted'));

      server = createAgentServer({ runner, audit: () => {} });
      await new Promise<void>((resolve) => server!.listen(socketPath, resolve));

      // Out-of-catalog action -> 404 (Phase 8 exit criterion)
      const unknown = await request({ socketPath }, 'POST', '/execute', { actionId: 'shell:exec', requestId: 'req-1' });
      expect(unknown.status).toBe(404);
      expect(unknown.json.error).toBe('unknown_action');

      // Free parameters -> 400
      const extraParams = await request({ socketPath }, 'POST', '/execute', {
        actionId: 'restart:ollama',
        requestId: 'req-2',
        args: ['--evil'],
      });
      expect(extraParams.status).toBe(400);
      expect(extraParams.json.error).toBe('forbidden_parameters');

      // Valid allowlisted action -> 200
      const valid = await request({ socketPath }, 'POST', '/execute', { actionId: 'gaming:start', requestId: 'req-3' });
      expect(valid.status).toBe(200);
      expect(valid.json).toMatchObject({ ok: true, actionId: 'gaming:start', requestId: 'req-3' });
      expect(runner).toHaveBeenCalledTimes(1);
    },
  );

  it('answers 429 busy for a held lock and above MAX_INFLIGHT, and frees both when actions end', async () => {
    const pending: Array<() => void> = [];
    const runner = vi.fn(
      (spec: ActionSpec, requestId: string) =>
        new Promise<ExecutionResult>((resolve) => pending.push(() => resolve(okResult(spec, requestId)))),
    );
    const target = await listenTcp(createAgentServer({ runner, audit: () => {} }));
    const exec = (actionId: string, requestId: string) => request(target, 'POST', '/execute', { actionId, requestId });
    const waitForRunning = async (n: number) => {
      while (pending.length < n) await new Promise((r) => setTimeout(r, 5));
    };

    const gamingStart = exec('gaming:start', 'g1');
    await waitForRunning(1);
    // Same lock (gaming transitions) -> busy; the runner is never called for it.
    await expect(exec('gaming:stop', 'g2')).resolves.toMatchObject({ status: 429, json: { error: 'busy' } });
    await expect(exec('gaming:start', 'g3')).resolves.toMatchObject({ status: 429 });

    const others = [exec('gaming:status', 's1'), exec('restart:ollama', 'r1'), exec('restart:whisper', 'r2')];
    await waitForRunning(MAX_INFLIGHT);
    await expect(exec('restart:piper', 'r3')).resolves.toMatchObject({ status: 429, json: { error: 'busy' } });
    expect(runner).toHaveBeenCalledTimes(MAX_INFLIGHT);

    for (const release of pending.splice(0)) release();
    await expect(gamingStart).resolves.toMatchObject({ status: 200 });
    for (const res of await Promise.all(others)) expect(res.status).toBe(200);

    const after = exec('gaming:stop', 'g4');
    await waitForRunning(1);
    pending.splice(0).forEach((release) => release());
    await expect(after).resolves.toMatchObject({ status: 200, json: { actionId: 'gaming:stop' } });
  });

  it('writes one JSON audit line per outcome to stdout, without command output or request bodies', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    const runner = vi.fn(async (spec: ActionSpec, requestId: string) => okResult(spec, requestId, 'SECRET-STDOUT'));
    const target = await listenTcp(createAgentServer({ runner }));

    await request(target, 'POST', '/execute', { actionId: 'backup:run', requestId: 'a1' });
    await request(target, 'POST', '/execute', { actionId: 'shell:exec', requestId: 'a2' });
    await request(target, 'POST', '/execute', { actionId: 'backup:run', requestId: 'a3', token: 'SECRET-PARAM' });
    await request(target, 'GET', '/nope');

    const records = lines.map((l) => JSON.parse(l) as AuditRecord);
    expect(records.every((r) => r.component === 'jarvis-agent' && typeof r.ts === 'string')).toBe(true);
    expect(records.map((r) => [r.event, r.status ?? null, r.reason ?? null, r.actionId ?? null])).toEqual([
      ['start', null, null, 'backup:run'],
      ['end', 200, null, 'backup:run'],
      ['rejected', 404, 'unknown_action', 'shell:exec'],
      ['rejected', 400, 'forbidden_parameters', null],
      ['rejected', 404, 'not_found', null],
    ]);
    expect(records[1]).toMatchObject({ requestId: 'a1', ok: true, exitCode: 0, durationMs: 12 });
    const all = lines.join('\n');
    expect(all).not.toContain('SECRET-STDOUT');
    expect(all).not.toContain('SECRET-PARAM');
  });

  it('logs 413 for oversized bodies and 400 for malformed JSON', async () => {
    const records: AuditRecord[] = [];
    const target = await listenTcp(createAgentServer({ runner: vi.fn(), audit: (r) => records.push(r) }));

    await request(target, 'POST', '/execute', { actionId: 'backup:run', requestId: 'x'.repeat(5_000) }).catch(() => undefined);
    const malformed = await new Promise<number>((resolve, reject) => {
      const req = http.request({ ...target, method: 'POST', path: '/execute', agent: false }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end('{not json');
    });

    expect(malformed).toBe(400);
    expect(records.map((r) => [r.event, r.status, r.reason])).toEqual([
      ['rejected', 413, 'body_too_large'],
      ['rejected', 400, 'invalid_json'],
    ]);
  });

  it('requestTimeout only bounds receiving the request: a slow action still gets its answer', async () => {
    const runner = vi.fn(async (spec: ActionSpec, requestId: string) => {
      await new Promise((r) => setTimeout(r, 600));
      return okResult(spec, requestId);
    });
    const target = await listenTcp(
      createAgentServer({
        runner,
        audit: () => {},
        http: { requestTimeout: 200, headersTimeout: 150, connectionsCheckingInterval: 50, keepAliveTimeout: 1_000 },
      }),
    );

    await expect(request(target, 'POST', '/execute', { actionId: 'backup:check', requestId: 'slow-1' })).resolves.toMatchObject({
      status: 200,
      json: { ok: true, actionId: 'backup:check' },
    });
  });
});
