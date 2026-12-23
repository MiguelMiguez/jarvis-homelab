import { Injectable } from '@nestjs/common';
import http from 'node:http';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

export interface HostAgentExecutionResult {
  ok: boolean;
  actionId: string;
  requestId: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
}

/**
 * Longest agent action is restart:<id> (systemctl waits for jarvis-restart@<id>.service: unit
 * TimeoutStartSec=60 s, agent timeout 65 s): wait a bit longer than the agent itself.
 */
export const HOST_AGENT_TIMEOUT_MS = 70_000;
/** The agent caps stdout/stderr at 8 KiB each; anything larger than this is not a valid answer. */
export const HOST_AGENT_MAX_RESPONSE_BYTES = 64 * 1024;
/** stderr excerpt surfaced in ToolError details on a failed action. */
export const HOST_AGENT_STDERR_EXCERPT_CHARS = 500;

/** Runtime check of the agent response shape (the socket peer is trusted, its output is not). */
export function isHostAgentExecutionResult(value: unknown): value is HostAgentExecutionResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.ok === 'boolean' &&
    typeof v.actionId === 'string' &&
    typeof v.requestId === 'string' &&
    (v.exitCode === null || typeof v.exitCode === 'number') &&
    typeof v.stdout === 'string' &&
    typeof v.stderr === 'string' &&
    typeof v.durationMs === 'number'
  );
}

function failedActionError(actionId: string, result: HostAgentExecutionResult): ToolError {
  const stderr = result.stderr.trim();
  const excerpt =
    stderr.length > HOST_AGENT_STDERR_EXCERPT_CHARS ? `${stderr.slice(0, HOST_AGENT_STDERR_EXCERPT_CHARS)}…` : stderr;
  const details = [`exitCode: ${result.exitCode === null ? 'desconocido' : String(result.exitCode)}`];
  if (excerpt) details.push(`stderr: ${excerpt}`);
  return new ToolError('execution_failed', `La acción ${actionId} falló en el host.`, details);
}

/**
 * Unix-socket client for jarvis-agent (Phase 8, ADR-0010).
 * Sends strictly { actionId, requestId } — never free parameters or shell strings.
 */
@Injectable()
export class HostAgentClient {
  constructor(private readonly config: AppConfigService) {}

  get configured(): boolean {
    return this.config.hostAgentSocketPath !== null;
  }

  async execute(actionId: string, requestId: string, signal?: AbortSignal): Promise<HostAgentExecutionResult> {
    const socketPath = this.config.hostAgentSocketPath;
    if (!socketPath) {
      throw new ToolError('execution_failed', 'Agente de host (jarvis-agent) no está configurado todavía.');
    }

    const body = JSON.stringify({ actionId, requestId });

    return new Promise<HostAgentExecutionResult>((resolve, reject) => {
      let settled = false;
      // Declared up front: an already-aborted signal settles before the timer is created.
      let timer: NodeJS.Timeout | undefined;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        fn();
      };

      const req = http.request(
        {
          socketPath,
          path: '/execute',
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let total = 0;
          res.on('data', (chunk: Buffer) => {
            total += chunk.length;
            if (total > HOST_AGENT_MAX_RESPONSE_BYTES) {
              // Oversized answer: stop reading and discard what was buffered.
              chunks.length = 0;
              req.destroy();
              done(() => reject(new ToolError('execution_failed', 'Respuesta demasiado grande del agente de host.')));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            if (settled) return;
            const raw = Buffer.concat(chunks).toString('utf8');
            let parsed: unknown;
            try {
              parsed = JSON.parse(raw);
            } catch {
              done(() => reject(new ToolError('execution_failed', 'Respuesta inválida del agente de host.')));
              return;
            }
            const status = res.statusCode ?? 500;
            if (status === 404) {
              done(() => reject(new ToolError('tool_not_found', `Acción ${actionId} fuera de catálogo en jarvis-agent.`)));
              return;
            }
            // The agent answers 500 with a full ExecutionResult when the command itself failed.
            if (status === 500 && isHostAgentExecutionResult(parsed)) {
              const result = parsed;
              done(() => reject(failedActionError(actionId, result)));
              return;
            }
            if (status >= 400) {
              const msg =
                parsed && typeof parsed === 'object' && 'message' in parsed && typeof parsed.message === 'string'
                  ? parsed.message
                  : `jarvis-agent respondió HTTP ${status}`;
              done(() => reject(new ToolError('execution_failed', msg)));
              return;
            }
            if (!isHostAgentExecutionResult(parsed)) {
              done(() => reject(new ToolError('execution_failed', 'Respuesta inválida del agente de host.')));
              return;
            }
            const result = parsed;
            done(() => resolve(result));
          });
          res.on('error', () => {
            done(() => reject(new ToolError('execution_failed', 'Se cortó la respuesta del agente de host.')));
          });
        },
      );

      // Registered before any destroy() so an early abort never surfaces as an unhandled error.
      req.on('error', () => {
        done(() => reject(new ToolError('execution_failed', 'No se pudo conectar al socket Unix de jarvis-agent.')));
      });

      const onAbort = () => {
        req.destroy();
        done(() => reject(new ToolError('timeout', 'Operación cancelada o expirada en jarvis-agent.')));
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });

      timer = setTimeout(onAbort, HOST_AGENT_TIMEOUT_MS);

      req.end(body);
    });
  }
}
