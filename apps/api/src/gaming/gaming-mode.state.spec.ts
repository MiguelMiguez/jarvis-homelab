import { vi } from 'vitest';
import { ToolError } from '../tools/tool-error.js';
import { GAMING_STATE_TTL_MS, GamingModeStateService } from './gaming-mode.state.js';

function agentAnswering(stdout: string, exitCode = 0) {
  return {
    configured: true,
    execute: vi.fn(async (actionId: string, requestId: string) => ({
      ok: true,
      actionId,
      requestId,
      exitCode,
      stdout,
      stderr: '',
      durationMs: 2,
    })),
  };
}

function withClock(service: GamingModeStateService, start = 1_000_000) {
  let now = start;
  service.now = () => now;
  return { advance: (ms: number) => (now += ms) };
}

describe('GamingModeStateService (ADR-0017)', () => {
  it('asks jarvis-agent (gaming:status) lazily and caches the answer for the TTL', async () => {
    const agent = agentAnswering('active\n');
    const service = new GamingModeStateService(agent as never);
    const clock = withClock(service);

    await expect(service.isActive()).resolves.toBe(true);
    await expect(service.isActive()).resolves.toBe(true);
    expect(agent.execute).toHaveBeenCalledTimes(1);
    expect(agent.execute).toHaveBeenCalledWith('gaming:status', expect.stringMatching(/^gaming-state-[0-9a-f-]{36}$/), expect.any(AbortSignal));

    clock.advance(GAMING_STATE_TTL_MS - 1);
    await service.isActive();
    expect(agent.execute).toHaveBeenCalledTimes(1);

    clock.advance(1);
    agent.execute.mockResolvedValueOnce({ ok: true, actionId: 'gaming:status', requestId: 'x', exitCode: 3, stdout: 'inactive\n', stderr: '', durationMs: 1 });
    await expect(service.isActive()).resolves.toBe(false);
    expect(agent.execute).toHaveBeenCalledTimes(2);
  });

  it('treats "activating" (prepare running) as active and "deactivating"/"failed" as not active', async () => {
    for (const [stdout, expected] of [
      ['activating', true],
      ['deactivating', false],
      ['failed', false],
      ['garbage <script>', false],
    ] as const) {
      const service = new GamingModeStateService(agentAnswering(stdout, 3) as never);
      await expect(service.isActive()).resolves.toBe(expected);
    }
  });

  it('assumes inactive on agent failures and caches that too (no latency on every request)', async () => {
    const agent = {
      configured: true,
      execute: vi.fn(async () => Promise.reject(new ToolError('execution_failed', 'socket down'))),
    };
    const service = new GamingModeStateService(agent as never);
    withClock(service);

    await expect(service.isActive()).resolves.toBe(false);
    await expect(service.isActive()).resolves.toBe(false);
    expect(agent.execute).toHaveBeenCalledTimes(1);
  });

  it('never calls the agent when it is not configured', async () => {
    const agent = { configured: false, execute: vi.fn() };
    const service = new GamingModeStateService(agent as never);
    await expect(service.isActive()).resolves.toBe(false);
    expect(agent.execute).not.toHaveBeenCalled();
  });

  it('record() from gaming.start/stop wins over the cache and resets the TTL', async () => {
    const agent = agentAnswering('inactive', 3);
    const service = new GamingModeStateService(agent as never);
    const clock = withClock(service);

    await expect(service.isActive()).resolves.toBe(false);
    service.record(true);
    await expect(service.isActive()).resolves.toBe(true);
    clock.advance(GAMING_STATE_TTL_MS - 1);
    await expect(service.isActive()).resolves.toBe(true);
    expect(agent.execute).toHaveBeenCalledTimes(1);
  });

  it('coalesces concurrent refreshes and never lets a stale refresh overwrite a newer record()', async () => {
    let resolveExec: (value: unknown) => void = () => {};
    const agent = {
      configured: true,
      execute: vi.fn(() => new Promise((resolve) => (resolveExec = resolve))),
    };
    const service = new GamingModeStateService(agent as never);
    withClock(service);

    const first = service.isActive();
    const second = service.isActive();
    expect(agent.execute).toHaveBeenCalledTimes(1);

    // gaming.start answers while the (older) status query is still in flight.
    service.record(true);
    resolveExec({ ok: true, actionId: 'gaming:status', requestId: 'x', exitCode: 3, stdout: 'inactive', stderr: '', durationMs: 1 });

    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    await expect(service.isActive()).resolves.toBe(true);
  });

  it('fetchStatus (gaming.status tool) propagates agent errors instead of hiding them', async () => {
    const agent = {
      configured: true,
      execute: vi.fn(async () => Promise.reject(new ToolError('execution_failed', 'not configured'))),
    };
    const service = new GamingModeStateService(agent as never);
    await expect(service.fetchStatus('inv-1')).rejects.toMatchObject({ code: 'execution_failed' });
  });
});
