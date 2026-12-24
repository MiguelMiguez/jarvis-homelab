import { vi } from 'vitest';
import { AssistantMessageWriter } from './assistant-message.writer.js';

function setup(options: { intervalMs?: number; maxPendingChars?: number } = {}) {
  let now = 0;
  const update = vi.fn(async (_args: { where: { id: string }; data: Record<string, unknown> }) => ({}));
  const logger = { warn: vi.fn() };
  const writer = new AssistantMessageWriter({ message: { update } } as never, 'msg-1', logger, {
    intervalMs: options.intervalMs ?? 1_000,
    maxPendingChars: options.maxPendingChars ?? 100,
    now: () => now,
  });
  const datas = () => update.mock.calls.map(([args]) => args.data);
  return { writer, update, logger, datas, advance: (ms: number) => (now += ms) };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('AssistantMessageWriter (throttled partial persistence)', () => {
  it('stores the first output immediately as streaming, then at most once per interval', async () => {
    const { writer, datas, advance } = setup();

    writer.append('Hola');
    writer.append(', ');
    advance(500);
    writer.append('¿cómo ');
    advance(600);
    writer.append('estás?');
    await settle();

    expect(datas()).toEqual([
      { content: 'Hola', status: 'streaming' },
      { content: 'Hola, ¿cómo estás?', status: 'streaming' },
    ]);
  });

  it('also flushes when enough characters are pending, before the interval', async () => {
    const { writer, datas } = setup({ maxPendingChars: 10 });

    writer.append('a');
    writer.append('bcdef');
    writer.append('ghijklmnop');
    await settle();

    expect(datas().map((d) => d.content)).toEqual(['a', 'abcdefghijklmnop']);
  });

  it('checkpoint() stores unsaved text before a (possibly slow) tool runs, and is a no-op when clean', async () => {
    const { writer, datas } = setup();

    writer.checkpoint(); // tool call before any text: row becomes streaming
    writer.append('x');
    writer.append('y');
    writer.checkpoint();
    writer.checkpoint();
    await settle();

    expect(datas()).toEqual([
      { content: '', status: 'streaming' },
      { content: 'xy', status: 'streaming' },
    ]);
  });

  it('finalize waits for pending writes and stores the final state last (with truncated error message)', async () => {
    const { writer, update, datas } = setup();
    let release!: () => void;
    update.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({}))));

    writer.append('parcial');
    const done = writer.finalize({
      status: 'error',
      usage: { promptTokens: 3, completionTokens: 2 },
      errorCode: 'timeout',
      errorMessage: 'x'.repeat(600),
    });
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    release();
    await done;

    expect(datas()[1]).toEqual({
      content: 'parcial',
      status: 'error',
      errorCode: 'timeout',
      errorMessage: 'x'.repeat(500),
      promptTokens: 3,
      completionTokens: 2,
    });
  });

  it('logs and skips a failed partial write; the next write carries the full text', async () => {
    const { writer, update, logger, datas, advance } = setup();
    update.mockRejectedValueOnce(new Error('db down'));

    writer.append('uno ');
    advance(1_000);
    writer.append('dos');
    await writer.finalize({ status: 'complete', usage: { promptTokens: 1, completionTokens: 1 } });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
    expect(datas().at(-1)).toMatchObject({ content: 'uno dos', status: 'complete', errorCode: null });
  });
});
