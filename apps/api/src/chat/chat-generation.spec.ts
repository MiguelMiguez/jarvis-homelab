import { vi } from 'vitest';
import { ChatGeneration, type ChatStreamEvent } from './chat-generation.js';
import type { MessageDto } from './dto/chat.dto.js';

const USER_MESSAGE: MessageDto = {
  id: 'u-1',
  role: 'user',
  content: 'Hola',
  status: 'complete',
  errorCode: null,
  errorMessage: null,
  provider: null,
  model: null,
  promptTokens: null,
  completionTokens: null,
  createdAt: '2026-12-24T12:00:00.000Z',
};
const START = { provider: 'ollama', model: 'm', locality: 'local' as const, messageId: 'a-1' };

function accepted(onSettled?: (g: ChatGeneration) => void): ChatGeneration {
  const generation = new ChatGeneration('conv-1', 'user-1', onSettled);
  generation.accept(USER_MESSAGE, START);
  return generation;
}

describe('ChatGeneration', () => {
  it('replays a compact log (consecutive deltas merged) to late subscribers, then forwards live events', () => {
    const generation = accepted();
    generation.emit({ event: 'delta', data: { text: 'a' } });
    generation.emit({ event: 'delta', data: { text: 'b' } });
    generation.emit({ event: 'tool_call', data: { callId: 'c', toolId: 't', arguments: {} } });
    generation.emit({ event: 'delta', data: { text: 'c' } });

    const seen: ChatStreamEvent[] = [];
    generation.subscribe((e) => seen.push(e));
    generation.emit({ event: 'delta', data: { text: 'd' } });

    expect(seen).toEqual([
      { event: 'user_message', data: USER_MESSAGE },
      { event: 'start', data: START },
      { event: 'delta', data: { text: 'ab' } },
      { event: 'tool_call', data: { callId: 'c', toolId: 't', arguments: {} } },
      { event: 'delta', data: { text: 'c' } },
      // Live deltas are forwarded as they come (not merged).
      { event: 'delta', data: { text: 'd' } },
    ]);
    expect(generation.content).toBe('abcd');
    expect(generation.status).toBe('streaming');
  });

  it('merges consecutive thinking chunks of the same blockId in the replay log', () => {
    const generation = accepted();
    generation.emit({ event: 'thinking', data: { blockId: 's1_0', stageId: 'stage_1', step: 1, text: 'Paso ' } });
    generation.emit({ event: 'thinking', data: { blockId: 's1_0', stageId: 'stage_1', step: 1, text: 'uno.' } });
    generation.emit({ event: 'thinking', data: { blockId: 's1_1', stageId: 'stage_1', step: 2, text: 'Paso dos.' } });

    const seen: ChatStreamEvent[] = [];
    generation.subscribe((e) => seen.push(e));
    expect(seen.filter((e) => e.event === 'thinking')).toEqual([
      { event: 'thinking', data: { blockId: 's1_0', stageId: 'stage_1', step: 1, text: 'Paso uno.' } },
      { event: 'thinking', data: { blockId: 's1_1', stageId: 'stage_1', step: 2, text: 'Paso dos.' } },
    ]);
  });

  it('releases its slot before listeners see the terminal event, and replays it to later subscribers', () => {
    const order: string[] = [];
    const generation = accepted(() => order.push('settled'));
    generation.subscribe((e) => order.push(e.event));

    generation.finish({ event: 'error', data: { code: 'cancelled', message: 'x', retryable: false } });
    generation.emit({ event: 'delta', data: { text: 'ignored' } });

    expect(order).toEqual(['user_message', 'start', 'settled', 'error']);
    expect(generation.outcome).toBe('cancelled');
    const late: string[] = [];
    const detach = generation.subscribe((e) => late.push(e.event));
    detach();
    expect(late).toEqual(['user_message', 'start', 'error']);
  });

  it('isolates a throwing subscriber from the generation and the other subscribers', () => {
    const generation = accepted();
    const good = vi.fn();
    generation.subscribe((e) => {
      if (e.event === 'delta') throw new Error('socket closed');
    });
    generation.subscribe(good);

    expect(() => generation.emit({ event: 'delta', data: { text: 'x' } })).not.toThrow();
    generation.emit({ event: 'delta', data: { text: 'y' } });

    expect(good).toHaveBeenCalledWith({ event: 'delta', data: { text: 'y' } });
  });

  it('only aborts its signal on explicit cancel()', () => {
    const generation = accepted();
    const detach = generation.subscribe(() => undefined);
    detach();
    expect(generation.signal.aborted).toBe(false);
    generation.cancel();
    expect(generation.signal.aborted).toBe(true);
  });
});
