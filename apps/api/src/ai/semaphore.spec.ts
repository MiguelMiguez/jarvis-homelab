import { Semaphore } from './semaphore.js';

const never = () => new AbortController().signal;

describe('Semaphore', () => {
  it('grants up to max slots immediately and queues the rest until a release', async () => {
    const sem = new Semaphore(1);
    const release = await sem.acquire(1_000, never());
    let granted = false;
    const waiting = sem.acquire(1_000, never()).then((r) => {
      granted = true;
      return r;
    });

    await Promise.resolve();
    expect(granted).toBe(false);
    release();
    const second = await waiting;
    expect(granted).toBe(true);
    expect(sem.inUse).toBe(1);
    second();
    expect(sem.inUse).toBe(0);
  });

  it('rejects with busy when the wait exceeds the timeout', async () => {
    const sem = new Semaphore(1);
    await sem.acquire(1_000, never());

    await expect(sem.acquire(20, never())).rejects.toMatchObject({ code: 'busy', retryable: true });
  });

  it('rejects with cancelled when the caller aborts while queued, and frees the queue position', async () => {
    const sem = new Semaphore(1);
    const release = await sem.acquire(1_000, never());
    const controller = new AbortController();
    const waiting = sem.acquire(1_000, controller.signal);

    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'cancelled' });
    release();
    expect(sem.inUse).toBe(0);
  });

  it('ignores double release', async () => {
    const sem = new Semaphore(2);
    const release = await sem.acquire(1_000, never());
    release();
    release();
    expect(sem.inUse).toBe(0);
  });
});
