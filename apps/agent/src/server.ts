import http from 'node:http';
import { ACTION_CATALOG } from './catalog.js';
import { runCatalogAction, type ActionRunner, type ExecutionResult } from './executor.js';

const MAX_BODY_BYTES = 4_096;
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;
const ALLOWED_BODY_KEYS = new Set(['actionId', 'requestId']);
/** Actions running at the same time (all keys). Further requests get 429 busy, never a queue. */
export const MAX_INFLIGHT = 4;
/** Upper bound for strings echoed into the audit log (unknown action ids come from the caller). */
const MAX_LOGGED_CHARS = 64;

export type AuditEvent = 'request' | 'rejected' | 'start' | 'end';

/**
 * One JSON line per event on stdout (journald). Never contains request bodies, command output or
 * anything secret: only the route, status, validated ids and timings (ADR-0010 review, M2).
 */
export interface AuditRecord {
  ts: string;
  component: 'jarvis-agent';
  event: AuditEvent;
  method: string;
  path: string;
  status?: number;
  reason?: string;
  actionId?: string;
  requestId?: string;
  ok?: boolean;
  exitCode?: number | null;
  durationMs?: number;
}

export type AuditLogger = (record: AuditRecord) => void;

export const consoleAuditLogger: AuditLogger = (record) => {
  console.log(JSON.stringify(record));
};

export interface AgentServerOptions {
  runner?: ActionRunner;
  audit?: AuditLogger;
  /** Passed to http.createServer (timeouts are set by main.ts). */
  http?: http.ServerOptions;
}

/**
 * Lock key of an action: the Gaming Mode transitions (start/stop) share one lock so they never run
 * concurrently; every other action (including the read-only gaming:status) locks on its own id.
 */
export function lockKeyFor(actionId: string): string {
  return actionId.startsWith('gaming:') && actionId !== 'gaming:status' ? 'gaming' : actionId;
}

function clip(value: string): string {
  return value.length > MAX_LOGGED_CHARS ? `${value.slice(0, MAX_LOGGED_CHARS)}…` : value;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * HTTP server bound exclusively to a Unix domain socket (ADR-0010).
 * Accepts ONLY:
 * - GET /health
 * - GET /actions (lists static catalog IDs)
 * - POST /execute with exact JSON { actionId, requestId } — no free parameters allowed.
 * At most MAX_INFLIGHT actions run at once and never two with the same lock key (429 busy).
 */
export function createAgentServer(options: AgentServerOptions | ActionRunner = {}): http.Server {
  const opts: AgentServerOptions = typeof options === 'function' ? { runner: options } : options;
  const runner = opts.runner ?? runCatalogAction;
  const audit = opts.audit ?? consoleAuditLogger;
  const heldLocks = new Set<string>();
  let inflight = 0;

  return http.createServer(opts.http ?? {}, async (req, res) => {
    const method = req.method ?? 'GET';
    const path = clip((req.url ?? '/').split('?')[0] ?? '/');
    const log = (record: Omit<AuditRecord, 'ts' | 'component' | 'method' | 'path'>) =>
      audit({ ts: new Date().toISOString(), component: 'jarvis-agent', method, path, ...record });
    const reject = (status: number, reason: string, payload: unknown, ids: { actionId?: string; requestId?: string } = {}) => {
      log({ event: 'rejected', status, reason, ...ids });
      sendJson(res, status, payload);
    };

    if (method === 'GET' && req.url === '/health') {
      log({ event: 'request', status: 200 });
      sendJson(res, 200, { status: 'ok', actions: ACTION_CATALOG.size });
      return;
    }

    if (method === 'GET' && req.url === '/actions') {
      log({ event: 'request', status: 200 });
      sendJson(res, 200, {
        actions: [...ACTION_CATALOG.values()].map((a) => ({ id: a.id, description: a.description })),
      });
      return;
    }

    if (method === 'POST' && req.url === '/execute') {
      let parsed: unknown;
      try {
        parsed = await readJsonBody(req);
      } catch (err) {
        const tooLarge = err instanceof Error && err.message === 'body_too_large';
        reject(tooLarge ? 413 : 400, tooLarge ? 'body_too_large' : 'invalid_json', {
          error: 'invalid_request',
          message: 'Malformed or oversized JSON body',
        });
        return;
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        reject(400, 'not_an_object', { error: 'invalid_request', message: 'Body must be a JSON object' });
        return;
      }

      const obj = parsed as Record<string, unknown>;
      const extraKeys = Object.keys(obj).filter((k) => !ALLOWED_BODY_KEYS.has(k));
      if (extraKeys.length > 0) {
        reject(400, 'forbidden_parameters', {
          error: 'forbidden_parameters',
          message: `Free parameters are not allowed: ${extraKeys.join(', ')}`,
        });
        return;
      }

      const { actionId, requestId } = obj;
      if (typeof actionId !== 'string' || typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) {
        reject(400, 'invalid_ids', { error: 'invalid_request', message: 'actionId and valid requestId are required' });
        return;
      }

      const spec = ACTION_CATALOG.get(actionId);
      if (!spec) {
        reject(
          404,
          'unknown_action',
          { error: 'unknown_action', message: `Action "${actionId}" is not in the static catalog` },
          { actionId: clip(actionId), requestId },
        );
        return;
      }

      const lockKey = lockKeyFor(spec.id);
      if (inflight >= MAX_INFLIGHT || heldLocks.has(lockKey)) {
        reject(
          429,
          inflight >= MAX_INFLIGHT ? 'max_inflight' : 'action_locked',
          { error: 'busy', message: 'Another action is already running; retry later' },
          { actionId: spec.id, requestId },
        );
        return;
      }

      inflight += 1;
      heldLocks.add(lockKey);
      log({ event: 'start', actionId: spec.id, requestId });
      let result: ExecutionResult | undefined;
      try {
        result = await runner(spec, requestId);
      } catch {
        // runCatalogAction never rejects; a failing runner must still answer (and release the lock).
        result = undefined;
      } finally {
        inflight -= 1;
        heldLocks.delete(lockKey);
        log({
          event: 'end',
          actionId: spec.id,
          requestId,
          status: result?.ok ? 200 : 500,
          ok: result?.ok ?? false,
          exitCode: result?.exitCode ?? null,
          durationMs: result?.durationMs,
        });
      }
      if (!result) {
        sendJson(res, 500, { error: 'execution_failed', message: 'The action could not be executed' });
        return;
      }
      sendJson(res, result.ok ? 200 : 500, result);
      return;
    }

    reject(404, 'not_found', { error: 'not_found' });
  });
}
