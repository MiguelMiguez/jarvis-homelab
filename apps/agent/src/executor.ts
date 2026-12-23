import { execFile } from 'node:child_process';
import type { ActionSpec } from './catalog.js';

export interface ExecutionResult {
  ok: boolean;
  actionId: string;
  requestId: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
}

const MAX_OUTPUT_CHARS = 8_192;

export type ActionRunner = (spec: ActionSpec, requestId: string) => Promise<ExecutionResult>;

/**
 * Executes a catalog action via execFile with shell=false.
 * Output is capped to prevent memory spikes or log flooding. A non-zero exit listed in
 * `spec.okExitCodes` counts as success (read-only queries); timeouts and signals never do.
 */
export function runCatalogAction(spec: ActionSpec, requestId: string): Promise<ExecutionResult> {
  const started = performance.now();
  return new Promise<ExecutionResult>((resolve) => {
    execFile(
      spec.command,
      [...spec.args],
      {
        shell: false,
        timeout: spec.timeoutMs,
        maxBuffer: 1024 * 1024,
        env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' },
      },
      (error, stdout, stderr) => {
        const durationMs = Math.round(performance.now() - started);
        const exitCode =
          error && typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? ((error as unknown as { code: number }).code)
            : error
              ? 1
              : 0;
        const toleratedExit =
          error !== null &&
          !error.killed &&
          typeof (error as { code?: unknown }).code === 'number' &&
          (spec.okExitCodes ?? []).includes(exitCode);
        const ok = !error || toleratedExit;
        resolve({
          ok,
          actionId: spec.id,
          requestId,
          exitCode,
          stdout: String(stdout ?? '').slice(0, MAX_OUTPUT_CHARS),
          stderr: String(stderr ?? (error && !ok ? error.message : '')).slice(0, MAX_OUTPUT_CHARS),
          durationMs,
        });
      },
    );
  });
}
