import type { Response } from 'express';

export const SSE_HEARTBEAT_MS = 15_000;

/** Serializes one Server-Sent Event. Data is JSON, so it never contains raw newlines. */
export function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Switches an Express response to SSE and returns helpers to write events and stop heartbeats. */
export function openSse(res: Response) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // Disables response buffering in reverse proxies that honour it.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // SSE comment lines keep idle connections (model loading) open through proxies.
  const heartbeat = setInterval(() => res.write(': ping\n\n'), SSE_HEARTBEAT_MS);
  return {
    send(event: string, data: unknown): void {
      if (!res.writableEnded && !res.destroyed) res.write(formatSseEvent(event, data));
    },
    close(): void {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    },
  };
}
