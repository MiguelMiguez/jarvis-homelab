import { describe, expect, it } from 'vitest';
import type { ChatGenerationAction, ChatGenerationState, ChatMessage, ChatStreamEvents, SseEvent } from '../../interfaces';
import { chatGenerationReducer, initialChatGenerationState, isGenerationActive } from './chatGenerationReducer';

const A = 'conv-a';
const B = 'conv-b';

const userMessage = (id: string, content: string): ChatMessage => ({
  id,
  role: 'user',
  content,
  status: 'complete',
  errorCode: null,
  errorMessage: null,
  provider: null,
  model: null,
  promptTokens: null,
  completionTokens: null,
  createdAt: '2026-12-24T12:00:00.000Z',
});

const event = (conversationId: string, value: SseEvent<ChatStreamEvents>): ChatGenerationAction => ({
  type: 'event',
  conversationId,
  event: value,
});

const run = (actions: ChatGenerationAction[], state: ChatGenerationState = initialChatGenerationState()) =>
  actions.reduce(chatGenerationReducer, state);

const start = (conversationId: string, messageId = 'reply-1') =>
  event(conversationId, { event: 'start', data: { provider: 'ollama', model: 'qwen', locality: 'local', messageId } });
const delta = (conversationId: string, text: string) => event(conversationId, { event: 'delta', data: { text } });
const done = (conversationId: string, messageId = 'reply-1') =>
  event(conversationId, {
    event: 'done',
    data: { messageId, usage: { promptTokens: 10, completionTokens: 5 }, finishReason: 'stop' },
  });

describe('chatGenerationReducer', () => {
  it('keeps streaming into a conversation after switching to another one', () => {
    const state = run([
      { type: 'open', conversationId: A },
      { type: 'send_started', conversationId: A, content: 'hola' },
      event(A, { event: 'user_message', data: userMessage('u1', 'hola') }),
      start(A),
      delta(A, 'Buen'),
      { type: 'leave', conversationId: A },
      { type: 'open', conversationId: B },
      delta(A, 'as tardes'),
    ]);

    const generation = state.generations[A];
    expect(generation?.phase).toBe('streaming');
    expect(generation?.content).toBe('Buenas tardes');
    expect(generation?.userMessage?.id).toBe('u1');
    expect(generation?.optimisticUser).toBeNull();
    expect(state.viewing).toBe(B);
  });

  it('marks a reply finished while away as unread and clears it on open', () => {
    const away = run([
      { type: 'open', conversationId: A },
      { type: 'send_started', conversationId: A, content: 'hola' },
      start(A),
      delta(A, 'Listo'),
      { type: 'leave', conversationId: A },
      { type: 'open', conversationId: B },
      done(A),
    ]);
    expect(away.unread[A]).toBe(true);
    expect(away.generations[A]?.phase).toBe('done');
    expect(away.generations[A]?.completedMessage).toMatchObject({ id: 'reply-1', content: 'Listo', status: 'complete' });
    expect(away.settledCount).toBe(1);

    const back = chatGenerationReducer(away, { type: 'open', conversationId: A });
    expect(back.unread[A]).toBeUndefined();
    // Finished entries are dropped on open: the thread reloads the stored messages.
    expect(back.generations[A]).toBeUndefined();
  });

  it('does not mark unread when the reply finishes on screen', () => {
    const state = run([{ type: 'open', conversationId: A }, { type: 'send_started', conversationId: A, content: 'x' }, start(A), done(A)]);
    expect(state.unread[A]).toBeUndefined();
  });

  it('resume starts empty, replays the merged text and then appends live deltas', () => {
    const state = run([
      { type: 'resume_started', conversationId: A },
      event(A, { event: 'user_message', data: userMessage('u1', 'hola') }),
      start(A),
      delta(A, 'Texto acumulado'), // replay: consecutive deltas merged server-side
      event(A, { event: 'tool_call', data: { callId: 'c1', toolId: 'system.status', arguments: {} } }),
      event(A, { event: 'tool_result', data: { callId: 'c1', toolId: 'system.status', status: 'succeeded' } }),
      delta(A, ' y en vivo'),
    ]);
    const generation = state.generations[A];
    expect(generation?.origin).toBe('resume');
    expect(generation?.content).toBe('Texto acumulado y en vivo');
    expect(generation?.messageId).toBe('reply-1');
    expect(generation?.toolActivity).toEqual([
      { callId: 'c1', toolId: 'system.status', status: 'succeeded', approvalId: undefined, message: undefined },
    ]);
  });

  it('a resume after a dropped stream restarts from empty (no duplicated text)', () => {
    const state = run([
      { type: 'send_started', conversationId: A, content: 'hola' },
      start(A),
      delta(A, 'Parcial'),
      { type: 'resume_started', conversationId: A },
      start(A),
      delta(A, 'Parcial completo'),
    ]);
    expect(state.generations[A]?.content).toBe('Parcial completo');
  });

  it('cancel: error event with code cancelled ends as cancelled, keeping the partial text', () => {
    const requested = run([
      { type: 'send_started', conversationId: A, content: 'hola' },
      start(A),
      delta(A, 'Parcial'),
      { type: 'cancel_requested', conversationId: A },
    ]);
    expect(requested.generations[A]?.cancelling).toBe(true);

    const state = chatGenerationReducer(
      requested,
      event(A, { event: 'error', data: { code: 'cancelled', message: 'Cancelled', retryable: false } }),
    );
    expect(state.generations[A]).toMatchObject({ phase: 'cancelled', content: 'Parcial', cancelling: false, errorCode: 'cancelled' });
    expect(isGenerationActive(state.generations[A])).toBe(false);
  });

  it('cancel confirmed without a watching stream ends as cancelled', () => {
    const state = run([
      { type: 'resume_started', conversationId: A },
      { type: 'cancel_requested', conversationId: A },
      { type: 'cancel_confirmed', conversationId: A },
    ]);
    expect(state.generations[A]?.phase).toBe('cancelled');
  });

  it('a failed cancel request clears the cancelling flag', () => {
    const state = run([
      { type: 'send_started', conversationId: A, content: 'x' },
      { type: 'cancel_requested', conversationId: A },
      { type: 'cancel_failed', conversationId: A },
    ]);
    expect(state.generations[A]?.cancelling).toBe(false);
  });

  it('other errors end as error with their code', () => {
    const state = run([
      { type: 'send_started', conversationId: A, content: 'x' },
      event(A, { event: 'error', data: { code: 'timeout', message: 'Timeout', retryable: true } }),
    ]);
    expect(state.generations[A]).toMatchObject({ phase: 'error', errorCode: 'timeout' });
  });

  it('ignores late events of a finished stream', () => {
    const finished = run([{ type: 'send_started', conversationId: A, content: 'x' }, start(A), delta(A, 'a'), done(A)]);
    expect(chatGenerationReducer(finished, delta(A, 'b'))).toBe(finished);
  });

  it('refusal keeps the text as failed and restores it into an empty draft', () => {
    const state = run([
      { type: 'set_draft', key: A, value: '' },
      { type: 'send_started', conversationId: A, content: 'hola' },
      { type: 'send_refused', conversationId: A, content: 'hola', error: 'Ocupado', errorCode: 'too_many_generations' },
    ]);
    expect(state.generations[A]).toMatchObject({ phase: 'error', refused: true, optimisticUser: 'hola', error: 'Ocupado' });
    expect(state.drafts[A]).toBe('hola');

    const typedAgain = run(
      [
        { type: 'set_draft', key: A, value: 'otra cosa' },
        { type: 'send_refused', conversationId: A, content: 'hola', error: 'Ocupado' },
      ],
      state,
    );
    expect(typedAgain.drafts[A]).toBe('otra cosa');
  });

  it('resume answered 204 drops the entry and asks for a reload', () => {
    const state = run([{ type: 'resume_started', conversationId: A }, { type: 'resume_idle', conversationId: A }]);
    expect(state.generations[A]).toBeUndefined();
    expect(state.refresh[A]).toBe(1);
    expect(state.settledCount).toBe(1);
  });

  it('keeps drafts per conversation and removes empty ones', () => {
    const state = run([
      { type: 'set_draft', key: A, value: 'borrador A' },
      { type: 'set_draft', key: B, value: 'borrador B' },
      { type: 'open', conversationId: B },
      { type: 'set_draft', key: B, value: '' },
    ]);
    expect(state.drafts).toEqual({ [A]: 'borrador A' });
  });

  it('opening a conversation keeps its active reply', () => {
    const state = run([
      { type: 'send_started', conversationId: A, content: 'x' },
      { type: 'open', conversationId: B },
      { type: 'open', conversationId: A },
    ]);
    expect(state.generations[A]?.phase).toBe('connecting');
  });

  it('restores stored unread markers', () => {
    expect(initialChatGenerationState([A]).unread).toEqual({ [A]: true });
  });

  it('tracks routing, plan stage updates, thinking blocks and live status', () => {
    const state = run([
      { type: 'send_started', conversationId: A, content: 'Creá 3 proyectos' },
      event(A, {
        event: 'start',
        data: {
          provider: 'ollama',
          model: 'qwen3:8b',
          locality: 'local',
          messageId: 'm1',
          plan: {
            strategy: 'staged_batch',
            reason: '2 etapas',
            totalStages: 2,
            stages: [
              { id: 'stage_1', index: 0, title: 'Lote 1/2', objective: 'A|B', agentId: 'productivity', agentName: 'Proyectos', status: 'pending' },
              { id: 'stage_2', index: 1, title: 'Lote 2/2', objective: 'C', agentId: 'productivity', agentName: 'Proyectos', status: 'pending' },
            ],
          },
        },
      }),
      event(A, { event: 'stage_update', data: { stageId: 'stage_1', status: 'running' } }),
      event(A, { event: 'status', data: { phase: 'thinking', label: 'Pensando…', stageId: 'stage_1', step: 1 } }),
      event(A, { event: 'thinking', data: { blockId: 'b1', stageId: 'stage_1', step: 1, text: 'Paso ' } }),
      event(A, { event: 'thinking', data: { blockId: 'b1', stageId: 'stage_1', step: 1, text: 'uno.' } }),
      event(A, { event: 'stage_update', data: { stageId: 'stage_1', status: 'completed', summary: '2 ok', durationMs: 500 } }),
    ]);

    const gen = state.generations[A];
    expect(gen?.plan?.stages[0]).toMatchObject({ status: 'completed', summary: '2 ok', durationMs: 500 });
    expect(gen?.plan?.stages[1]?.status).toBe('pending');
    expect(gen?.thinkingBlocks).toEqual([{ blockId: 'b1', stageId: 'stage_1', step: 1, text: 'Paso uno.' }]);
    expect(gen?.liveStatus?.label).toBe('Pensando…');
  });
});
