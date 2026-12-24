import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { ChatGeneration } from './chat-generation.js';
import { streamGenerationOverSse } from './chat-generation.sse.js';
import type { MessageDto } from './dto/chat.dto.js';

/** Minimal Express response double: records what is written and can simulate a client disconnect. */
class FakeResponse extends EventEmitter {
  statusCode = 0;
  headers: Record<string, string> = {};
  body = '';
  writableEnded = false;
  destroyed = false;
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  setHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = value;
  }
  flushHeaders() {}
  write(chunk: string) {
    this.body += chunk;
    return true;
  }
  end() {
    this.writableEnded = true;
    this.emit('close');
  }
  disconnect() {
    this.destroyed = true;
    this.emit('close');
  }
}

const USER_MESSAGE = { id: 'u-1', role: 'user', content: 'Hola' } as MessageDto;
const START = { provider: 'ollama', model: 'm', locality: 'local' as const, messageId: 'a-1' };

function events(body: string): string[] {
  return [...body.matchAll(/^event: (\w+)$/gm)].map((m) => m[1]!);
}

describe('streamGenerationOverSse', () => {
  it('a client disconnect stops the stream but never cancels the generation', async () => {
    const generation = new ChatGeneration('conv-1', 'user-1');
    generation.accept(USER_MESSAGE, START);
    const res = new FakeResponse();

    const streaming = streamGenerationOverSse(res as unknown as Response, generation);
    generation.emit({ event: 'delta', data: { text: 'Hola' } });
    res.disconnect();
    await streaming;
    generation.emit({ event: 'delta', data: { text: ' mundo' } });

    expect(generation.signal.aborted).toBe(false);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(events(res.body)).toEqual(['user_message', 'start', 'delta']);
    expect(generation.content).toBe('Hola mundo');
  });

  it('replays, follows live events and ends the response after done', async () => {
    const generation = new ChatGeneration('conv-1', 'user-1');
    generation.accept(USER_MESSAGE, START);
    generation.emit({ event: 'delta', data: { text: 'Ho' } });
    generation.emit({ event: 'delta', data: { text: 'la' } });
    const res = new FakeResponse();

    const streaming = streamGenerationOverSse(res as unknown as Response, generation);
    generation.emit({ event: 'delta', data: { text: '!' } });
    generation.finish({
      event: 'done',
      data: { messageId: 'a-1', usage: { promptTokens: 1, completionTokens: 1 }, finishReason: 'stop' },
    });
    await streaming;

    expect(events(res.body)).toEqual(['user_message', 'start', 'delta', 'delta', 'done']);
    expect(res.body).toContain('data: {"text":"Hola"}');
    expect(res.writableEnded).toBe(true);
  });

  it('a generation that already finished is replayed with its terminal event and closed', async () => {
    const generation = new ChatGeneration('conv-1', 'user-1');
    generation.accept(USER_MESSAGE, START);
    generation.finish({ event: 'error', data: { code: 'cancelled', message: 'Generation cancelled', retryable: false } });
    const res = new FakeResponse();

    await streamGenerationOverSse(res as unknown as Response, generation);

    expect(events(res.body)).toEqual(['user_message', 'start', 'error']);
    expect(res.writableEnded).toBe(true);
  });
});
