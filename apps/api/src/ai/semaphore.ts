import { LlmError } from './llm-error.js';

/**
 * Counting semaphore with a bounded wait. Limits simultaneous generations per provider
 * (a single GPU should not run several models/requests at once).
 */
export class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(readonly max: number) {}

  get inUse(): number {
    return this.active;
  }

  /** Resolves to a release function (idempotent). Rejects with `busy` or `cancelled`. */
  acquire(timeoutMs: number, signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) return Promise.reject(new LlmError('cancelled', 'Request cancelled'));
    if (this.active < this.max) {
      this.active += 1;
      return Promise.resolve(this.releaser());
    }

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        const index = this.waiters.indexOf(grant);
        if (index !== -1) this.waiters.splice(index, 1);
      };
      const grant = () => {
        cleanup();
        this.active += 1;
        resolve(this.releaser());
      };
      const onAbort = () => {
        cleanup();
        reject(new LlmError('cancelled', 'Request cancelled'));
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new LlmError('busy', 'The model is busy with other requests, try again shortly', true));
      }, timeoutMs);
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(grant);
    });
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
      this.waiters[0]?.();
    };
  }
}
