import type { Response } from 'express';
import { isTerminal, type ChatGeneration } from './chat-generation.js';
import { openSse } from './sse.js';

/**
 * Streams a generation to one HTTP client: replay of what was produced so far, then live events,
 * ending after `done`/`error`. Resolves when the stream ends or the client disconnects. A
 * disconnect only stops watching: the generation keeps running and is persisted (ADR-0025).
 */
export function streamGenerationOverSse(res: Response, generation: ChatGeneration): Promise<void> {
  return new Promise((resolve) => {
    if (res.destroyed || res.writableEnded) {
      resolve();
      return;
    }
    const sse = openSse(res);
    let closed = false;
    let detach: () => void = () => undefined;
    const close = () => {
      if (closed) return;
      closed = true;
      detach();
      sse.close();
      resolve();
    };
    res.on('close', close);
    detach = generation.subscribe((event) => {
      if (closed) return;
      sse.send(event.event, event.data);
      if (isTerminal(event)) close();
    });
    // The replay may already have ended the stream (finished generation): drop the listener.
    if (closed) detach();
  });
}
