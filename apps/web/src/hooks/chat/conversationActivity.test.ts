import { describe, expect, it } from 'vitest';
import type { ConversationGeneration, ConversationListEntry } from '../../interfaces';
import { conversationActivity } from './conversationActivity';

type Entry = Pick<ConversationListEntry, 'activeGeneration' | 'lastAssistantStatus'>;

const idle: Entry = { activeGeneration: null, lastAssistantStatus: 'complete' };

const live = (overrides: Partial<ConversationGeneration>): ConversationGeneration => ({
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

describe('conversationActivity', () => {
  it('nothing to show for an idle conversation', () => {
    expect(conversationActivity(idle, undefined, false)).toBeUndefined();
  });

  it('live entry: generating, or awaiting approval when the latest tool waits for a human', () => {
    expect(conversationActivity(idle, live({ phase: 'connecting' }), false)).toEqual({
      kind: 'generating',
      label: 'Generando respuesta',
    });
    expect(
      conversationActivity(idle, live({ toolActivity: [{ callId: 'c', toolId: 't', status: 'pending_approval' }] }), false),
    ).toEqual({ kind: 'awaiting_approval', label: 'Esperando aprobación' });
  });

  it('live entry wins over a stale list DTO', () => {
    const stale: Entry = { activeGeneration: { messageId: 'r', status: 'streaming' }, lastAssistantStatus: 'streaming' };
    expect(conversationActivity(stale, live({ phase: 'cancelled' }), false)?.kind).toBe('cancelled');
    expect(conversationActivity(stale, live({ phase: 'error' }), false)?.kind).toBe('error');
    expect(conversationActivity(stale, live({ phase: 'done' }), false)).toBeUndefined();
  });

  it('unread after finishing elsewhere', () => {
    expect(conversationActivity(idle, live({ phase: 'done' }), true)).toEqual({ kind: 'unread', label: 'Respuesta nueva' });
    expect(conversationActivity(idle, undefined, true)?.kind).toBe('unread');
  });

  it('falls back to the list DTO without a live entry', () => {
    expect(conversationActivity({ activeGeneration: { messageId: null, status: 'pending' }, lastAssistantStatus: null }, undefined, false)?.kind).toBe(
      'generating',
    );
    expect(conversationActivity({ activeGeneration: null, lastAssistantStatus: 'error' }, undefined, false)).toEqual({
      kind: 'error',
      label: 'Error en la respuesta',
    });
    expect(conversationActivity({ activeGeneration: null, lastAssistantStatus: 'cancelled' }, undefined, false)).toEqual({
      kind: 'cancelled',
      label: 'Cancelada',
    });
  });

  it('a refused send (nothing stored) does not change the list state', () => {
    expect(conversationActivity(idle, live({ phase: 'error', refused: true }), false)).toBeUndefined();
  });
});
