import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';

export interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Context of the HTTP request being handled, if any (undefined in jobs or at startup). */
export function currentRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/**
 * Assigns a server-generated request id (returned in X-Request-Id) used to correlate logs and
 * audit events. Incoming X-Request-Id headers are ignored so clients cannot forge correlation ids.
 */
export function requestContextMiddleware(_req: Request, res: Response, next: NextFunction): void {
  const requestId = randomUUID();
  res.setHeader(REQUEST_ID_HEADER, requestId);
  storage.run({ requestId }, next);
}
