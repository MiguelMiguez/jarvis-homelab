import {
  CANCELLED_ERROR_CODE,
  type ChatGenerationAction,
  type ChatGenerationState,
  type ChatMessage,
  type ChatStreamEvents,
  type ConversationGeneration,
  type GenerationOrigin,
  type SseEvent,
  type ToolActivityItem,
} from '../../interfaces';

/**
 * Pure state machine of the app-level chat generation store (ChatGenerationProvider). One entry
 * per conversation: streams keep updating their own entry whichever conversation is on screen, so
 * switching conversation or page never loses a reply in progress.
 */

export function initialChatGenerationState(unreadIds: readonly string[] = []): ChatGenerationState {
  return {
    generations: {},
    unread: Object.fromEntries(unreadIds.map((id) => [id, true] as const)),
    drafts: {},
    viewing: null,
    refresh: {},
    settledCount: 0,
  };
}

export function isGenerationActive(generation: ConversationGeneration | undefined): boolean {
  return generation?.phase === 'connecting' || generation?.phase === 'streaming';
}

function blankGeneration(conversationId: string, origin: GenerationOrigin): ConversationGeneration {
  return {
    conversationId,
    phase: 'connecting',
    origin,
    content: '',
    toolActivity: [],
    userMessage: null,
    optimisticUser: null,
    refused: false,
    cancelling: false,
  };
}

function withGeneration(state: ChatGenerationState, generation: ConversationGeneration): ChatGenerationState {
  return { ...state, generations: { ...state.generations, [generation.conversationId]: generation } };
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

function applyToolResult(
  activity: readonly ToolActivityItem[],
  data: ChatStreamEvents['tool_result'],
): ToolActivityItem[] {
  const update: Partial<ToolActivityItem> = {
    status: data.status,
    approvalId: data.approvalId,
    message: data.message,
    ...(data.stageId !== undefined && { stageId: data.stageId }),
    ...(data.durationMs !== undefined && { durationMs: data.durationMs }),
    ...(data.invocationId !== undefined && { invocationId: data.invocationId }),
    ...(data.errorCode !== undefined && { errorCode: data.errorCode }),
    ...(data.resultPreview !== undefined && { resultPreview: data.resultPreview }),
  };
  if (!activity.some((item) => item.callId === data.callId)) {
    return [...activity, { callId: data.callId, toolId: data.toolId, status: data.status, ...update }];
  }
  return activity.map((item) => (item.callId === data.callId ? { ...item, ...update } : item));
}

function completedMessage(generation: ConversationGeneration, data: ChatStreamEvents['done']): ChatMessage {
  return {
    id: data.messageId,
    role: 'assistant',
    content: generation.content,
    status: 'complete',
    errorCode: null,
    errorMessage: null,
    provider: generation.provider ?? null,
    model: generation.model ?? null,
    promptTokens: data.usage.promptTokens,
    completionTokens: data.usage.completionTokens,
    ...(data.trace !== undefined && { trace: data.trace }),
    createdAt: new Date().toISOString(),
  };
}

function applyEvent(
  state: ChatGenerationState,
  generation: ConversationGeneration,
  event: SseEvent<ChatStreamEvents>,
): ChatGenerationState {
  switch (event.event) {
    case 'user_message':
      return withGeneration(state, { ...generation, userMessage: event.data, optimisticUser: null });
    case 'start':
      return withGeneration(state, {
        ...generation,
        phase: 'streaming',
        provider: event.data.provider,
        model: event.data.model,
        locality: event.data.locality,
        agentId: event.data.agentId ?? generation.agentId,
        agentName: event.data.agentName ?? generation.agentName,
        messageId: event.data.messageId ?? generation.messageId,
        ...(event.data.routing !== undefined && { routing: event.data.routing }),
        ...(event.data.context !== undefined && { context: event.data.context }),
        ...(event.data.plan !== undefined && { plan: event.data.plan }),
      });
    case 'thinking': {
      const existing = generation.thinkingBlocks ?? [];
      const idx = existing.findIndex((b) => b.blockId === event.data.blockId);
      const nextBlocks =
        idx === -1
          ? [
              ...existing,
              {
                blockId: event.data.blockId,
                ...(event.data.stageId !== undefined && { stageId: event.data.stageId }),
                step: event.data.step,
                text: event.data.text,
              },
            ]
          : existing.map((b, i) => (i === idx ? { ...b, text: b.text + event.data.text } : b));
      return withGeneration(state, { ...generation, phase: 'streaming', thinkingBlocks: nextBlocks });
    }
    case 'status':
      return withGeneration(state, { ...generation, phase: 'streaming', liveStatus: event.data });
    case 'stage_update': {
      if (!generation.plan) return state;
      const stages = generation.plan.stages.map((s) =>
        s.id === event.data.stageId
          ? {
              ...s,
              status: event.data.status,
              ...(event.data.summary !== undefined && { summary: event.data.summary }),
              ...(event.data.error !== undefined && { error: event.data.error }),
              ...(event.data.durationMs !== undefined && { durationMs: event.data.durationMs }),
            }
          : s,
      );
      return withGeneration(state, { ...generation, phase: 'streaming', plan: { ...generation.plan, stages } });
    }
    case 'delta':
      return withGeneration(state, {
        ...generation,
        phase: 'streaming',
        content: generation.content + event.data.text,
        liveStatus: undefined,
      });
    case 'tool_call':
      if (generation.toolActivity.some((item) => item.callId === event.data.callId)) return state;
      return withGeneration(state, {
        ...generation,
        phase: 'streaming',
        toolActivity: [
          ...generation.toolActivity,
          {
            callId: event.data.callId,
            toolId: event.data.toolId,
            status: 'running',
            ...(event.data.stageId !== undefined && { stageId: event.data.stageId }),
            ...(event.data.step !== undefined && { step: event.data.step }),
            ...(Object.keys(event.data.arguments ?? {}).length > 0 && { arguments: event.data.arguments }),
          },
        ],
      });
    case 'tool_result':
      return withGeneration(state, { ...generation, toolActivity: applyToolResult(generation.toolActivity, event.data) });
    case 'done': {
      const finished = withGeneration(state, {
        ...generation,
        phase: 'done',
        messageId: event.data.messageId,
        completedMessage: completedMessage(generation, event.data),
        ...(event.data.trace !== undefined && { finalTrace: event.data.trace }),
        liveStatus: undefined,
        optimisticUser: null,
        cancelling: false,
      });
      const away = state.viewing !== generation.conversationId;
      return {
        ...finished,
        unread: away ? { ...state.unread, [generation.conversationId]: true } : state.unread,
        settledCount: state.settledCount + 1,
      };
    }
    case 'error': {
      const cancelled = event.data.code === CANCELLED_ERROR_CODE;
      return {
        ...withGeneration(state, {
          ...generation,
          phase: cancelled ? 'cancelled' : 'error',
          error: event.data.message,
          errorCode: event.data.code,
          optimisticUser: null,
          cancelling: false,
        }),
        settledCount: state.settledCount + 1,
      };
    }
    default:
      return state;
  }
}

export function chatGenerationReducer(state: ChatGenerationState, action: ChatGenerationAction): ChatGenerationState {
  switch (action.type) {
    case 'send_started':
      return withGeneration(state, { ...blankGeneration(action.conversationId, 'send'), optimisticUser: action.content });

    case 'send_refused': {
      const draft = state.drafts[action.conversationId] ?? '';
      return {
        ...withGeneration(state, {
          ...blankGeneration(action.conversationId, 'send'),
          phase: 'error',
          refused: true,
          optimisticUser: action.content,
          error: action.error,
          errorCode: action.errorCode,
        }),
        // Nothing was stored: give the text back to the composer unless the user typed again.
        drafts: draft ? state.drafts : { ...state.drafts, [action.conversationId]: action.content },
      };
    }

    case 'resume_started': {
      // The replay re-sends everything (user_message, start, merged text, tools): start empty.
      const previous = state.generations[action.conversationId];
      return withGeneration(state, {
        ...blankGeneration(action.conversationId, 'resume'),
        cancelling: isGenerationActive(previous) && (previous?.cancelling ?? false),
      });
    }

    case 'resume_idle': {
      const previous = state.generations[action.conversationId];
      if (!isGenerationActive(previous)) return state;
      // It ended while nobody watched: the stored thread is the source of truth now.
      return {
        ...state,
        generations: without(state.generations, action.conversationId),
        refresh: { ...state.refresh, [action.conversationId]: (state.refresh[action.conversationId] ?? 0) + 1 },
        settledCount: state.settledCount + 1,
      };
    }

    case 'event': {
      const generation = state.generations[action.conversationId];
      // Late events of a finished or discarded stream are ignored.
      if (!generation || !isGenerationActive(generation)) return state;
      return applyEvent(state, generation, action.event);
    }

    case 'stream_lost': {
      const generation = state.generations[action.conversationId];
      if (!generation || !isGenerationActive(generation)) return state;
      return {
        ...withGeneration(state, { ...generation, phase: 'error', error: action.error, errorCode: undefined, cancelling: false }),
        settledCount: state.settledCount + 1,
      };
    }

    case 'cancel_requested': {
      const generation = state.generations[action.conversationId];
      if (!generation || !isGenerationActive(generation) || generation.cancelling) return state;
      return withGeneration(state, { ...generation, cancelling: true });
    }

    case 'cancel_failed': {
      const generation = state.generations[action.conversationId];
      if (!generation?.cancelling) return state;
      return withGeneration(state, { ...generation, cancelling: false });
    }

    case 'cancel_confirmed': {
      const generation = state.generations[action.conversationId];
      if (!generation || !isGenerationActive(generation)) return state;
      return {
        ...withGeneration(state, {
          ...generation,
          phase: 'cancelled',
          errorCode: CANCELLED_ERROR_CODE,
          optimisticUser: null,
          cancelling: false,
        }),
        settledCount: state.settledCount + 1,
      };
    }

    case 'open': {
      const id = action.conversationId;
      if (!id) return state.viewing === null ? state : { ...state, viewing: null };
      const generation = state.generations[id];
      // Finished entries are dropped: the thread is about to be reloaded from the API.
      const generations = generation && !isGenerationActive(generation) ? without(state.generations, id) : state.generations;
      return { ...state, viewing: id, unread: without(state.unread, id), generations };
    }

    case 'leave':
      return state.viewing === action.conversationId ? { ...state, viewing: null } : state;

    case 'dismiss': {
      const generation = state.generations[action.conversationId];
      if (!generation || isGenerationActive(generation)) return state;
      return { ...state, generations: without(state.generations, action.conversationId) };
    }

    case 'set_draft': {
      if ((state.drafts[action.key] ?? '') === action.value) return state;
      const drafts = action.value ? { ...state.drafts, [action.key]: action.value } : without(state.drafts, action.key);
      return { ...state, drafts };
    }

    default:
      return state;
  }
}
