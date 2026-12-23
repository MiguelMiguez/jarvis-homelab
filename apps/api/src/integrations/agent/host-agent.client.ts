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

const DEFAULT_TIMEOUT_MS = 35_000;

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
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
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
            if (status >= 400) {
              const msg =
                parsed && typeof parsed === 'object' && 'message' in parsed && typeof parsed.message === 'string'
                  ? parsed.message
                  : `jarvis-agent respondió HTTP ${status}`;
              done(() => reject(new ToolError('execution_failed', msg)));
              return;
            }
            done(() => resolve(parsed as HostAgentExecutionResult));
          });
        },
      );

      const onAbort = () => {
        req.destroy();
        done(() => reject(new ToolError('timeout', 'Operación cancelada o expirada en jarvis-agent.')));
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(onAbort, DEFAULT_TIMEOUT_MS);

      req.on('error', () => {
        done(() => reject(new ToolError('execution_failed', 'No se pudo conectar al socket Unix de jarvis-agent.')));
      });

      req.end(body);
    });
  }
}
