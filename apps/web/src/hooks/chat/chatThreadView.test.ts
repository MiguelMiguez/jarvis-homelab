import { describe, expect, it } from 'vitest';
import type { ChatMessage, ConversationGeneration } from '../../interfaces';
import { buildThreadView, storedMessageState } from './chatThreadView';

const message = (overrides: Partial<ChatMessage> & Pick<ChatMessage, 'id' | 'role'>): ChatMessage => ({
  content: '',
  status: 'complete',
  errorCode: null,
  errorMessage: null,
  provider: null,
  model: null,
  promptTokens: null,
  completionTokens: null,
  createdAt: '2026-12-24T12:00:00.000Z',
  ...overrides,
});

const generation = (overrides: Partial<ConversationGeneration>): ConversationGeneration => ({
  conversationId: 'a',
  phase: 'streaming',
  origin: 'send',
  content: '',
  toolActivity: [],
  userMessage: null,
  optimisticUser: null,
  refused: false,
  cancelling: false,
  ...overrides,
});

const u1 = message({ id: 'u1', role: 'user', content: 'hola' });
const r1InProgress = message({ id: 'r1', role: 'assistant', content: 'Par', status: 'streaming' });

describe('buildThreadView', () => {
  it('returns the stored thread when there is no live entry', () => {
    expect(buildThreadView([u1], undefined)).toEqual({ messages: [u1], pending: null, optimisticUser: null });
  });

  it('replaces the stored in-progress row with the live reply and dedupes the user message', () => {
    const view = buildThreadView(
      [u1, r1InProgress],
      generation({ userMessage: u1, messageId: 'r1', content: 'Parcial fresco', model: 'qwen' }),
    );
    expect(view.messages.map((m) => m.id)).toEqual(['u1']);
    expect(view.pending).toMatchObject({ status: 'streaming', content: 'Parcial fresco', model: 'qwen' });
  });

  it('while resuming without replayed text shows the stored partial text', () => {
    const view = buildThreadView([u1, r1InProgress], generation({ origin: 'resume', phase: 'connecting' }));
    expect(view.pending).toMatchObject({ status: 'connecting', content: 'Par', resumed: true });
    expect(view.messages).toEqual([u1]);
  });

  it('shows the optimistic user text until the echo arrives', () => {
    const view = buildThreadView([], generation({ phase: 'connecting', optimisticUser: 'hola' }));
    expect(view.optimisticUser).toBe('hola');
    expect(view.pending?.status).toBe('connecting');
  });

  it('appends the finished reply once, preferring a stored complete copy', () => {
    const completed = message({ id: 'r1', role: 'assistant', content: 'Final' });
    const live = generation({ phase: 'done', userMessage: u1, messageId: 'r1', completedMessage: completed });
    expect(buildThreadView([], live).messages.map((m) => m.id)).toEqual(['u1', 'r1']);
    expect(buildThreadView([u1, r1InProgress], live).messages).toEqual([u1, completed]);
    const storedComplete = { ...completed, createdAt: '2026-12-24T12:00:05.000Z' };
    expect(buildThreadView([u1, storedComplete], live).messages).toEqual([u1, storedComplete]);
    expect(buildThreadView([u1, storedComplete], live).pending).toBeNull();
  });

  it('maps cancelled and error entries with Spanish text', () => {
    const cancelled = buildThreadView([u1], generation({ phase: 'cancelled', userMessage: u1, content: 'Parc', errorCode: 'cancelled' }));
    expect(cancelled.pending).toMatchObject({ status: 'cancelled', content: 'Parc', error: 'Respuesta cancelada.' });

    const failed = buildThreadView([u1], generation({ phase: 'error', userMessage: u1, errorCode: 'timeout', error: 'Timeout' }));
    expect(failed.pending?.error).toBe('El proveedor tardó demasiado en responder.');
  });

  it('keeps a refusal on the optimistic user message', () => {
    const view = buildThreadView(
      [],
      generation({ phase: 'error', refused: true, optimisticUser: 'hola', error: 'Ya hay 3 respuestas…' }),
    );
    expect(view.optimisticUser).toBe('hola');
    expect(view.pending).toMatchObject({ status: 'error', content: '', error: 'Ya hay 3 respuestas…', refused: true });
  });
});

describe('storedMessageState', () => {
  it('complete messages have no status text', () => {
    expect(storedMessageState(u1)).toEqual({ status: 'complete' });
  });

  it('interrupted replies explain the server restart', () => {
    const interrupted = message({ id: 'r', role: 'assistant', status: 'error', errorCode: 'interrupted', errorMessage: 'x' });
    expect(storedMessageState(interrupted)).toEqual({
      status: 'error',
      statusText: 'Respuesta interrumpida por reinicio del servidor',
    });
  });

  it('errors map known codes and fall back to the stored message', () => {
    expect(storedMessageState(message({ id: 'r', role: 'assistant', status: 'error', errorCode: 'unavailable' })).statusText).toBe(
      'El proveedor de IA no está disponible.',
    );
    expect(
      storedMessageState(message({ id: 'r', role: 'assistant', status: 'error', errorCode: 'raro', errorMessage: 'Detalle' })).statusText,
    ).toBe('Detalle');
  });

  it('cancelled replies say whether a partial text was kept', () => {
    expect(storedMessageState(message({ id: 'r', role: 'assistant', status: 'cancelled', content: 'Par' })).statusText).toBe(
      'Respuesta cancelada. Se guardó la parte generada.',
    );
    expect(storedMessageState(message({ id: 'r', role: 'assistant', status: 'cancelled' })).statusText).toBe('Respuesta cancelada.');
  });
});
