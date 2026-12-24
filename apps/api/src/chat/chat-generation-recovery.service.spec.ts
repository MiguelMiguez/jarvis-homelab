import { vi } from 'vitest';
import { ChatGenerationRecovery, INTERRUPTED_CODE, INTERRUPTED_MESSAGE } from './chat-generation-recovery.service.js';

describe('ChatGenerationRecovery (startup)', () => {
  it('marks replies left pending/streaming by a previous process as interrupted errors', async () => {
    const updateMany = vi.fn(async () => ({ count: 2 }));
    const before = Date.now();
    const recovery = new ChatGenerationRecovery({ message: { updateMany } } as never);

    await expect(recovery.recoverInterrupted()).resolves.toBe(2);

    expect(updateMany).toHaveBeenCalledWith({
      where: { status: { in: ['pending', 'streaming'] }, createdAt: { lt: expect.any(Date) } },
      data: { status: 'error', errorCode: INTERRUPTED_CODE, errorMessage: INTERRUPTED_MESSAGE },
    });
    // Only rows created before this process booted: generations started after boot are never touched.
    const [[args]] = updateMany.mock.calls as unknown as [[{ where: { createdAt: { lt: Date } } }]];
    expect(args.where.createdAt.lt.getTime()).toBeGreaterThanOrEqual(before);
    expect(args.where.createdAt.lt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('runs in the background on bootstrap and never prevents startup when the database is down', async () => {
    const updateMany = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    const recovery = new ChatGenerationRecovery({ message: { updateMany } } as never);

    expect(() => recovery.onApplicationBootstrap()).not.toThrow();
    await expect(recovery.recoverInterrupted()).resolves.toBe(0);
    expect(updateMany).toHaveBeenCalledTimes(2);
  });
});
