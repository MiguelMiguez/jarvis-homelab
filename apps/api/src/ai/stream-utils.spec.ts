import { LlmError } from './llm-error.js';
import { guardedStream, readLines } from './stream-utils.js';
import { collect, sleep } from './testing/fake-http.test-helper.js';

const enc = new TextEncoder();

async function* bytes(...parts: (string | Uint8Array)[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield typeof part === 'string' ? enc.encode(part) : part;
}

describe('readLines', () => {
  it('reassembles lines split across chunks and handles CRLF and a trailing partial line', async () => {
    await expect(collect(readLines(bytes('{"a":', '1}\r\n{"b"', ':2}\n', 'tail')))).resolves.toEqual([
      '{"a":1}',
      '{"b":2}',
      'tail',
    ]);
  });

  it('does not corrupt multi-byte UTF-8 characters cut between chunks', async () => {
    const encoded = enc.encode('¿Qué tal? ñ\n');
    const cut = 2; // inside "¿" (2 bytes)
    await expect(collect(readLines(bytes(encoded.slice(0, cut), encoded.slice(cut))))).resolves.toEqual([
      '¿Qué tal? ñ',
    ]);
  });
});

describe('guardedStream', () => {
  const timeouts = { firstTokenMs: 100, idleMs: 100, totalMs: 1_000 };

  async function* items(delays: number[], seen?: { signal?: AbortSignal }, signal?: AbortSignal) {
    if (seen) seen.signal = signal;
    for (const [i, delay] of delays.entries()) {
      await sleep(delay);
      yield i;
    }
  }

  it('passes items through when deadlines are met', async () => {
    const result = await collect(guardedStream((s) => items([10, 10, 10], undefined, s), timeouts, new AbortController().signal));
    expect(result).toEqual([0, 1, 2]);
  });

  it.each([
    ['first item', [300], /No response within 100 ms/],
    ['idle gap', [10, 300], /stalled for 100 ms/],
  ])('fails with timeout on a slow %s and aborts upstream', async (_label, delays, message) => {
    const seen: { signal?: AbortSignal } = {};
    const run = collect(guardedStream((s) => items(delays, seen, s), timeouts, new AbortController().signal));

    await expect(run).rejects.toMatchObject({ code: 'timeout', message: expect.stringMatching(message) });
    expect(seen.signal?.aborted).toBe(true);
  });

  it('enforces the total deadline even when items keep flowing', async () => {
    const run = collect(
      guardedStream((s) => items(Array(50).fill(30), undefined, s), { ...timeouts, totalMs: 200 }, new AbortController().signal),
    );
    await expect(run).rejects.toMatchObject({ code: 'timeout', message: expect.stringMatching(/complete answer/) });
  });

  it('maps external cancellation to LlmError("cancelled")', async () => {
    const outer = new AbortController();
    setTimeout(() => outer.abort(), 30);
    const run = collect(guardedStream((s) => items([10, 200], undefined, s), timeouts, outer.signal));

    await expect(run).rejects.toBeInstanceOf(LlmError);
    await expect(run).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('aborts the upstream request when the consumer stops early', async () => {
    const seen: { signal?: AbortSignal } = {};
    for await (const item of guardedStream((s) => items([1, 1, 1], seen, s), timeouts, new AbortController().signal)) {
      if (item === 0) break;
    }
    expect(seen.signal?.aborted).toBe(true);
  });
});
