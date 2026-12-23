import http from 'node:http';
import { ACTION_CATALOG } from './catalog.js';
import { runCatalogAction, type ActionRunner } from './executor.js';

const MAX_BODY_BYTES = 4_096;
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;
const ALLOWED_BODY_KEYS = new Set(['actionId', 'requestId']);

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
 */
export function createAgentServer(runner: ActionRunner = runCatalogAction): http.Server {
  return http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = req.url ?? '/';

    if (method === 'GET' && url === '/health') {
      sendJson(res, 200, { status: 'ok', actions: ACTION_CATALOG.size });
      return;
    }

    if (method === 'GET' && url === '/actions') {
      sendJson(res, 200, {
        actions: [...ACTION_CATALOG.values()].map((a) => ({ id: a.id, description: a.description })),
      });
      return;
    }

    if (method === 'POST' && url === '/execute') {
      let parsed: unknown;
      try {
        parsed = await readJsonBody(req);
      } catch (err) {
        const code = err instanceof Error && err.message === 'body_too_large' ? 413 : 400;
        sendJson(res, code, { error: 'invalid_request', message: 'Malformed or oversized JSON body' });
        return;
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        sendJson(res, 400, { error: 'invalid_request', message: 'Body must be a JSON object' });
        return;
      }

      const obj = parsed as Record<string, unknown>;
      const extraKeys = Object.keys(obj).filter((k) => !ALLOWED_BODY_KEYS.has(k));
      if (extraKeys.length > 0) {
        sendJson(res, 400, {
          error: 'forbidden_parameters',
          message: `Free parameters are not allowed: ${extraKeys.join(', ')}`,
        });
        return;
      }

      const { actionId, requestId } = obj;
      if (typeof actionId !== 'string' || typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) {
        sendJson(res, 400, { error: 'invalid_request', message: 'actionId and valid requestId are required' });
        return;
      }

      const spec = ACTION_CATALOG.get(actionId);
      if (!spec) {
        sendJson(res, 404, { error: 'unknown_action', message: `Action "${actionId}" is not in the static catalog` });
        return;
      }

      const result = await runner(spec, requestId);
      sendJson(res, result.ok ? 200 : 500, result);
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  });
}
