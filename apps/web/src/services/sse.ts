import { SSE_MAX_BUFFER_CHARS, SSE_MAX_EVENT_DATA_CHARS } from '../config/limits';
import type { RawSseEvent, SseEvent, SseStreamOptions } from '../interfaces';
import { ApiError, sendRequest } from './api';

/** Thrown by the parser when the stream exceeds the configured limits. */
export class SseLimitError extends Error {
  override readonly name: string = 'SseLimitError';
}

export interface SseParserLimits {
  /** Max characters pending without a line terminator (also the max length of one line). */
  maxBufferChars?: number;
  /** Max characters of `data:` accumulated for one event. */
  maxEventDataChars?: number;
}

/**
 * Incremental Server-Sent Events parser (WHATWG event-stream format).
 * jarvis-api (apps/api/src/chat/sse.ts) emits `event: <name>\ndata: <json>\n\n` and `: ping`
 * heartbeats every 15 s; comments are ignored. Partial chunks and CRLF split across chunks are
 * handled; an unterminated trailing event is discarded, as the spec requires.
 * Memory is bounded: exceeding a limit throws SseLimitError (a misbehaving or hostile peer could
 * otherwise stream an endless line or event).
 */
export function createSseParser(onEvent: (event: RawSseEvent) => void, limits: SseParserLimits = {}) {
  const maxBuffer = limits.maxBufferChars ?? SSE_MAX_BUFFER_CHARS;
  const maxData = limits.maxEventDataChars ?? SSE_MAX_EVENT_DATA_CHARS;
  let buffer = '';
  let eventName = '';
  let dataLines: string[] = [];
  let dataChars = 0;
  let lastEventId: string | undefined;

  const dispatch = () => {
    if (dataLines.length > 0) {
      onEvent({ event: eventName || 'message', data: dataLines.join('\n'), id: lastEventId });
    }
    eventName = '';
    dataLines = [];
    dataChars = 0;
  };

  const processLine = (line: string) => {
    if (line.length > maxBuffer) throw new SseLimitError(`SSE line exceeds ${maxBuffer} characters`);
    if (line === '') {
      dispatch();
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'event':
        eventName = value;
        break;
      case 'data':
        // +1 accounts for the "\n" joining data lines.
        dataChars += value.length + (dataLines.length > 0 ? 1 : 0);
        if (dataChars > maxData) throw new SseLimitError(`SSE event data exceeds ${maxData} characters`);
        dataLines.push(value);
        break;
      case 'id':
        if (!value.includes('\0')) lastEventId = value;
        break;
      default:
        break;
    }
  };

  return {
    feed(chunk: string): void {
      buffer += chunk;
      for (;;) {
        const match = /\r\n|\r|\n/.exec(buffer);
        if (!match) break;
        // A lone trailing "\r" may be the first half of "\r\n": wait for the next chunk.
        if (match[0] === '\r' && match.index === buffer.length - 1) break;
        const line = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        processLine(line);
      }
      if (buffer.length > maxBuffer) throw new SseLimitError(`SSE buffer exceeds ${maxBuffer} characters`);
    },
    reset(): void {
      buffer = '';
      eventName = '';
      dataLines = [];
      dataChars = 0;
    },
  };
}

function isEventStream(response: Response): boolean {
  return response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream') ?? false;
}

/**
 * POST that answers with an SSE stream (EventSource only supports GET and cannot send the CSRF
 * header, so this uses fetch + ReadableStream). Each event's `data` is decoded as JSON and passed
 * to `onEvent`, typed by the `TEvents` map. Requests refused before streaming (validation, 401,
 * 403 step-up, 409, 429...) reject with ApiError exactly like the JSON client. `signal` only stops
 * reading (for the chat, the server keeps generating: ADR-0025). Resolves when the stream ends.
 */
export async function postSse<TEvents extends object>(
  path: string,
  options: SseStreamOptions<TEvents>,
  limits: SseParserLimits = {},
): Promise<void> {
  await requestSse('POST', path, options, limits);
}

/**
 * GET that answers with an SSE stream, or `204 No Content` when there is nothing to stream.
 * Resolves true after a stream ended, false on 204.
 */
export function getSse<TEvents extends object>(
  path: string,
  options: Omit<SseStreamOptions<TEvents>, 'body'>,
  limits: SseParserLimits = {},
): Promise<boolean> {
  return requestSse('GET', path, options, limits);
}

async function requestSse<TEvents extends object>(
  method: 'GET' | 'POST',
  path: string,
  options: SseStreamOptions<TEvents>,
  limits: SseParserLimits,
): Promise<boolean> {
  const response = await sendRequest(method, path, { body: options.body, signal: options.signal }, 'text/event-stream');

  if (response.status === 204) {
    await response.body?.cancel();
    return false;
  }

  if (!isEventStream(response) || !response.body) {
    await response.body?.cancel();
    throw new ApiError({
      status: response.status,
      code: 'invalid_response',
      message: 'El servidor no devolvió un stream de eventos',
    });
  }

  options.onOpen?.();

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const parser = createSseParser((raw) => {
    let data: unknown;
    try {
      data = JSON.parse(raw.data) as unknown;
    } catch {
      throw new ApiError({ status: response.status, code: 'invalid_response', message: 'Evento SSE inválido' });
    }
    // Trust boundary: event names/payloads follow the server contract described by TEvents.
    options.onEvent({ event: raw.event, data } as SseEvent<TEvents>);
  }, limits);

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.feed(value);
    }
  } catch (error) {
    // Stop the download before surfacing the error.
    await reader.cancel().catch(() => undefined);
    if (error instanceof SseLimitError) {
      throw new ApiError({
        status: response.status,
        code: 'invalid_response',
        message: 'La respuesta del servidor excede el tamaño permitido',
      });
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
  return true;
}
