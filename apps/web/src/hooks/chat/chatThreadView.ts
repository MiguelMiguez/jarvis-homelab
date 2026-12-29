import type {
  ChatMessage,
  ConversationGeneration,
  MessageExecutionTrace,
  MessageStatus,
  PendingReply,
  PendingReplyStatus,
} from '../../interfaces';
import { chatErrorText } from './chatErrors';

function buildLiveTrace(generation: ConversationGeneration): MessageExecutionTrace | undefined {
  if (generation.finalTrace) return generation.finalTrace;
  if (
    !generation.routing &&
    !generation.context &&
    !generation.plan &&
    !(generation.thinkingBlocks && generation.thinkingBlocks.length > 0) &&
    generation.toolActivity.length === 0
  ) {
    return undefined;
  }
  return {
    version: 1,
    routing: generation.routing ?? {
      requested: 'auto',
      selectedAgentId: generation.agentId ?? 'orchestrator',
      selectedAgentName: generation.agentName ?? 'JARVIS',
      mode: 'auto',
      reason: 'En ejecución…',
      candidates: [],
      offeredTools: [],
    },
    context: generation.context ?? {
      historyMessagesIncluded: 0,
      historyMessagesAvailable: 0,
      toolPairsReinjected: 0,
      hasSummary: false,
      memoriesCount: 0,
      knowledgeChunksCount: 0,
      remindersCount: 0,
      locality: generation.locality ?? 'local',
      sensitivity: 'standard',
    },
    plan: generation.plan ?? {
      strategy: 'direct',
      reason: 'En ejecución…',
      totalStages: 1,
      stages: [],
    },
    thinking: generation.thinkingBlocks ?? [],
    toolCalls: generation.toolActivity.map((item) => ({
      callId: item.callId,
      toolId: item.toolId,
      arguments: item.arguments ?? {},
      status: item.status === 'running' ? 'succeeded' : item.status,
      ...(item.stageId !== undefined && { stageId: item.stageId }),
      ...(item.step !== undefined && { step: item.step }),
      ...(item.durationMs !== undefined && { durationMs: item.durationMs }),
      ...(item.invocationId !== undefined && { invocationId: item.invocationId }),
      ...(item.approvalId !== undefined && { approvalId: item.approvalId }),
      ...(item.errorCode !== undefined && { errorCode: item.errorCode }),
      ...(item.message !== undefined && { message: item.message }),
      ...(item.resultPreview !== undefined && { resultPreview: item.resultPreview }),
    })),
    totalSteps: generation.thinkingBlocks?.length ?? 0,
    verifiedMutations: 0,
    guardInterventions: 0,
  };
}

/** What the thread renders: stored messages merged with the live reply of the store. */
export interface ThreadView {
  messages: ChatMessage[];
  /** Assistant reply in progress (or the last one that failed / was cancelled live). */
  pending: PendingReply | null;
  /** User text not echoed by the server yet, or refused (then `pending` carries the error). */
  optimisticUser: string | null;
}

const IN_PROGRESS: ReadonlySet<MessageStatus> = new Set<MessageStatus>(['pending', 'streaming']);

const isInProgressReply = (message: ChatMessage) => message.role === 'assistant' && IN_PROGRESS.has(message.status);

const PHASE_STATUS: Record<'connecting' | 'streaming' | 'error' | 'cancelled', PendingReplyStatus> = {
  connecting: 'connecting',
  streaming: 'streaming',
  error: 'error',
  cancelled: 'cancelled',
};

/**
 * Merges the stored thread (GET /conversations/:id) with the store entry of that conversation.
 * The live entry wins over the stored in-progress row (same reply, fresher text); ids dedupe the
 * user message and the finished reply when the detail already contains them.
 */
export function buildThreadView(stored: readonly ChatMessage[], generation: ConversationGeneration | undefined): ThreadView {
  if (!generation) return { messages: [...stored], pending: null, optimisticUser: null };

  const active = generation.phase === 'connecting' || generation.phase === 'streaming';
  const storedInProgress = stored.find(isInProgressReply);
  const messages = stored.filter((message) => {
    if (active && isInProgressReply(message)) return false;
    if (generation.messageId && message.id === generation.messageId) {
      // A stored complete copy is authoritative once done; otherwise the live entry replaces it.
      return generation.phase === 'done' && message.status === 'complete';
    }
    return true;
  });

  if (generation.userMessage && !messages.some((message) => message.id === generation.userMessage?.id)) {
    messages.push(generation.userMessage);
  }

  if (generation.phase === 'done') {
    const done = generation.completedMessage;
    if (done && !messages.some((message) => message.id === done.id)) messages.push(done);
    return { messages, pending: null, optimisticUser: null };
  }

  const optimisticUser = generation.optimisticUser;
  const resumingWithoutText = generation.origin === 'resume' && generation.phase === 'connecting' && !generation.content;
  const liveTrace = buildLiveTrace(generation);
  const pending: PendingReply = {
    content: resumingWithoutText ? (storedInProgress?.content ?? '') : generation.content,
    status: PHASE_STATUS[generation.phase],
    provider: generation.provider ?? (resumingWithoutText ? storedInProgress?.provider ?? undefined : undefined),
    model: generation.model ?? (resumingWithoutText ? storedInProgress?.model ?? undefined : undefined),
    locality: generation.locality,
    agentName: generation.agentName,
    toolActivity: generation.toolActivity.length > 0 ? generation.toolActivity : undefined,
    ...(generation.liveStatus !== undefined && { liveStatus: generation.liveStatus }),
    ...(liveTrace !== undefined && { liveTrace }),
    resumed: generation.origin === 'resume' || undefined,
    cancelling: generation.cancelling || undefined,
    refused: generation.refused || undefined,
  };
  if (generation.phase === 'error' || generation.phase === 'cancelled') {
    pending.error = generation.refused ? generation.error : chatErrorText(generation.errorCode, generation.error);
  }
  return { messages, pending, optimisticUser };
}

/** Bubble state of a stored message (assistant replies may have ended with error/cancelled). */
export interface StoredMessageState {
  status: MessageStatus;
  statusText?: string;
}

export function storedMessageState(message: ChatMessage): StoredMessageState {
  switch (message.status) {
    case 'error':
      return { status: 'error', statusText: chatErrorText(message.errorCode, message.errorMessage) };
    case 'cancelled':
      return {
        status: 'cancelled',
        statusText: message.content ? 'Respuesta cancelada. Se guardó la parte generada.' : 'Respuesta cancelada.',
      };
    case 'pending':
    case 'streaming':
      return { status: message.status, statusText: 'Reanudando respuesta…' };
    default:
      return { status: 'complete' };
  }
}
