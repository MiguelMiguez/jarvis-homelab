import { describe, expect, it } from 'vitest';
import type { ActionSpec } from './catalog.js';
import { runCatalogAction } from './executor.js';

/** Runs the current Node binary (portable stand-in for a host command) with a fixed script. */
function nodeSpec(script: string, extra: Partial<ActionSpec> = {}): ActionSpec {
  return {
    id: 'test:node',
    description: 'test',
    command: process.execPath,
    args: ['-e', script],
    timeoutMs: 10_000,
    ...extra,
  };
}

describe('runCatalogAction exit code handling', () => {
  it('reports exit 0 as ok', async () => {
    const result = await runCatalogAction(nodeSpec("process.stdout.write('active')"), 'r1');
    expect(result).toMatchObject({ ok: true, exitCode: 0, stdout: 'active', requestId: 'r1' });
  });

  it('treats a non-zero exit listed in okExitCodes as a valid answer', async () => {
    const result = await runCatalogAction(
      nodeSpec("process.stdout.write('inactive'); process.exit(3)", { okExitCodes: [0, 3] }),
      'r2',
    );
    expect(result).toMatchObject({ ok: true, exitCode: 3, stdout: 'inactive', stderr: '' });
  });

  it('still fails on exit codes outside okExitCodes', async () => {
    const result = await runCatalogAction(nodeSpec('process.exit(4)', { okExitCodes: [0, 3] }), 'r3');
    expect(result).toMatchObject({ ok: false, exitCode: 4 });
  });

  it('fails on a non-zero exit when the action has no okExitCodes', async () => {
    const result = await runCatalogAction(nodeSpec('process.exit(3)'), 'r4');
    expect(result).toMatchObject({ ok: false, exitCode: 3 });
  });

  it('never tolerates a timeout, even if the exit code would be allowed', async () => {
    const result = await runCatalogAction(
      nodeSpec('setTimeout(() => {}, 5000)', { timeoutMs: 200, okExitCodes: [0, 1, 3] }),
      'r5',
    );
    expect(result.ok).toBe(false);
  });
});
