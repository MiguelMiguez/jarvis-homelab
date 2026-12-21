import type { StreamTimeouts } from '../config/app-config.service.js';
import { LlmError } from './llm-error.js';

/** Splits a byte stream into text lines (NDJSON, SSE). Handles chunks cut mid-line or mid-UTF-8. */
export async function* readLines(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      yield buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  if (buffer.length > 0) yield buffer;
}

/**
 * Runs `start(signal)` and enforces three deadlines, aborting the upstream request when any fires:
 * - first item (includes connection and model load),
 * - idle gap between items,
 * - total duration.
 * External cancellation via `outer` ends the stream with LlmError('cancelled').
 */
export async function* guardedStream<T>(
  start: (signal: AbortSignal) => AsyncIterable<T>,
  timeouts: StreamTimeouts,
  outer: AbortSignal,
): AsyncGenerator<T> {
  const controller = new AbortController();
  const abort = (error: LlmError) => {
    if (!controller.signal.aborted) controller.abort(error);
  };
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  // Raced below; also aborted in `finally` after the race is over, so mark it handled.
  aborted.catch(() => undefined);

  const onOuterAbort = () => abort(new LlmError('cancelled', 'Request cancelled'));
  if (outer.aborted) onOuterAbort();
  outer.addEventListener('abort', onOuterAbort, { once: true });

  const total = setTimeout(
    () => abort(new LlmError('timeout', `No complete answer within ${timeouts.totalMs} ms`, true)),
    timeouts.totalMs,
  );
  let gap = setTimeout(
    () => abort(new LlmError('timeout', `No response within ${timeouts.firstTokenMs} ms`, true)),
    timeouts.firstTokenMs,
  );
  const resetIdle = () => {
    clearTimeout(gap);
    gap = setTimeout(
      () => abort(new LlmError('timeout', `Stream stalled for ${timeouts.idleMs} ms`, true)),
      timeouts.idleMs,
    );
  };

  try {
    const iterator = start(controller.signal)[Symbol.asyncIterator]();
    while (true) {
      // Race each read against the abort so a stalled upstream cannot block us.
      const next = await Promise.race([iterator.next(), aborted]);
      if (next.done) return;
      resetIdle();
      yield next.value;
    }
  } catch (error) {
    if (controller.signal.reason instanceof LlmError) throw controller.signal.reason;
    throw error;
  } finally {
    clearTimeout(total);
    clearTimeout(gap);
    outer.removeEventListener('abort', onOuterAbort);
    // Stops the upstream HTTP request if the consumer stopped early or an error occurred.
    abort(new LlmError('cancelled', 'Request cancelled'));
  }
}
