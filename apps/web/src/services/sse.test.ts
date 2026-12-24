import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RawSseEvent } from '../interfaces';
import { ApiError } from './api';
import { SseLimitError, createSseParser, getSse, postSse } from './sse';

function collect(chunks: string[]): RawSseEvent[] {
  const events: RawSseEvent[] = [];
  const parser = createSseParser((event) => events.push(event));
  for (const chunk of chunks) parser.feed(chunk);
  return events;
}

describe('createSseParser', () => {
  it('parses the jarvis-api format and ignores heartbeats', () => {
    const events = collect([
      'event: start\ndata: {"provider":"ollama"}\n\n',
      ': ping\n\n',
      'event: delta\ndata: {"text":"Hola"}\n\n',
    ]);
    expect(events).toEqual([
      { event: 'start', data: '{"provider":"ollama"}', id: undefined },
      { event: 'delta', data: '{"text":"Hola"}', id: undefined },
    ]);
  });

  it('handles events split across chunks, including CRLF boundaries', () => {
    const events = collect(['event: del', 'ta\r', '\ndata: {"text":', '"a"}\r\n\r', '\n']);
    expect(events).toEqual([{ event: 'delta', data: '{"text":"a"}', id: undefined }]);
  });

  it('joins multi-line data and defaults the event name to "message"', () => {
    expect(collect(['data: one\ndata: two\n\n'])).toEqual([{ event: 'message', data: 'one\ntwo', id: undefined }]);
  });

  it('discards an unterminated trailing event', () => {
    expect(collect(['event: done\ndata: {}\n'])).toEqual([]);
  });
});

describe('createSseParser limits', () => {
  const limits = { maxBufferChars: 32, maxEventDataChars: 16 };

  it('throws when a line grows past the buffer limit without a terminator', () => {
    const parser = createSseParser(() => undefined, limits);
    parser.feed('data: ' + 'x'.repeat(20));
    expect(() => parser.feed('y'.repeat(20))).toThrow(SseLimitError);
  });

  it('throws when one complete line is longer than the limit', () => {
    const parser = createSseParser(() => undefined, limits);
    expect(() => parser.feed(`event: ${'e'.repeat(40)}\n`)).toThrow(SseLimitError);
  });

  it('throws when data lines of one event accumulate past the data limit', () => {
    const parser = createSseParser(() => undefined, limits);
    parser.feed('data: 1234567890\n');
    expect(() => parser.feed('data: 1234567890\n')).toThrow(SseLimitError);
  });

  it('resets the data budget after each dispatched event', () => {
    const events: RawSseEvent[] = [];
    const parser = createSseParser((event) => events.push(event), limits);
    for (let i = 0; i < 5; i += 1) parser.feed('data: 1234567890\n\n');
    expect(events).toHaveLength(5);
  });
});

describe('postSse', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('cancels the stream and throws invalid_response when a limit is exceeded', async () => {
    const cancel = vi.fn();
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(encoder.encode('data: ' + 'x'.repeat(64)));
      },
      cancel,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })),
    );

    const error = await postSse('/stream', { onEvent: () => undefined }, { maxBufferChars: 32 }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('invalid_response');
    expect(cancel).toHaveBeenCalled();
  });

  it('delivers parsed JSON events within limits', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: delta\ndata: {"text":"hola"}\n\n'));
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })),
    );
    const received: unknown[] = [];
    await postSse<{ delta: { text: string } }>('/stream', { onEvent: (event) => received.push(event) });
    expect(received).toEqual([{ event: 'delta', data: { text: 'hola' } }]);
  });
});

describe('getSse', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('resolves false on 204 (nothing to stream) without events', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const onEvent = vi.fn();
    await expect(getSse('/conversations/x/generation/stream', { onEvent })).resolves.toBe(false);
    expect(onEvent).not.toHaveBeenCalled();
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.method).toBe('GET');
  });

  it('resolves true after replaying the stream', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: delta\ndata: {"text":"todo junto"}\n\n: ping\n\n'));
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })),
    );
    const received: unknown[] = [];
    await expect(getSse<{ delta: { text: string } }>('/s', { onEvent: (event) => received.push(event) })).resolves.toBe(true);
    expect(received).toEqual([{ event: 'delta', data: { text: 'todo junto' } }]);
  });
});
