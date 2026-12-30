import type { FinishReason, ProviderLocality, TokenUsage } from '../ai/llm.types.js';
import type { MessageStatus } from '../generated/prisma/client.js';
import type {
  ContextThreadingTrace,
  ExecutionPlanTrace,
  GenerationLiveStatus,
  MessageExecutionTrace,
  PlanStageStatus,
  RoutingDecisionTrace,
} from './chat-trace.types.js';
import type { MessageDto } from './dto/chat.dto.js';

/** Status of a generation that is still running (the terminal ones live in the message row). */
export type ActiveGenerationStatus = Extract<MessageStatus, 'pending' | 'streaming'>;

export interface ToolCallEventData {
  callId: string;
  toolId: string;
  arguments: Record<string, unknown>;
  stageId?: string;
  step?: number;
}

export interface ToolResultEventData {
  callId: string;
  toolId: string;
  status: 'succeeded' | 'pending_approval' | 'deferred' | 'failed';
  stageId?: string;
  durationMs?: number;
  invocationId?: string;
  approvalId?: string;
  expiresAt?: string;
  errorCode?: string;
  message?: string;
  resultPreview?: string;
}

export interface ThinkingEventData {
  blockId: string;
  stageId?: string;
  step: number;
  text: string;
}

export interface StageUpdateEventData {
  stageId: string;
  status: PlanStageStatus;
  summary?: string;
  error?: string;
  durationMs?: number;
}

/** SSE contract of the chat reply streams (POST …/messages and GET …/generation/stream). */
export interface ChatStreamEventMap {
  user_message: MessageDto;
  /** `messageId` = the assistant message row being generated (additive field, ADR-0025). */
  start: {
    provider: string;
    model: string;
    locality: ProviderLocality;
    messageId: string;
    agentId?: string;
    agentName?: string;
    routing?: RoutingDecisionTrace;
    context?: ContextThreadingTrace;
    plan?: ExecutionPlanTrace;
  };
  thinking: ThinkingEventData;
  status: GenerationLiveStatus;
  stage_update: StageUpdateEventData;
  delta: { text: string };
  tool_call: ToolCallEventData;
  tool_result: ToolResultEventData;
  done: {
    messageId: string;
    usage: TokenUsage;
    finishReason: FinishReason;
    trace?: MessageExecutionTrace;
  };
  error: { code: string; message: string; retryable: boolean };
}

export type ChatStreamEvent = {
  [K in keyof ChatStreamEventMap]: { event: K; data: ChatStreamEventMap[K] };
}[keyof ChatStreamEventMap];

/** Events produced while the reply is generated (between `start` and the terminal event). */
export type ReplyEvent = Extract<
  ChatStreamEvent,
  { event: 'delta' | 'thinking' | 'status' | 'stage_update' | 'tool_call' | 'tool_result' }
>;
export type TerminalEvent = Extract<ChatStreamEvent, { event: 'done' | 'error' }>;
export type ErrorStreamEvent = Extract<ChatStreamEvent, { event: 'error' }>;
export type GenerationListener = (event: ChatStreamEvent) => void;

export function isTerminal(event: ChatStreamEvent): event is TerminalEvent {
  return event.event === 'done' || event.event === 'error';
}

/**
 * One assistant reply being generated server-side, owned by ChatGenerationRegistry and independent
 * of any HTTP connection. Keeps a compact replay log (consecutive deltas and thinking chunks of the
 * same block merged) so a client can attach at any moment and receive the accumulated reply
 * followed by the live events.
 */
export class ChatGeneration {
  readonly startedAt = new Date();
  readonly settled: Promise<void>;

  private readonly abortController = new AbortController();
  private readonly log: ChatStreamEvent[] = [];
  private readonly listeners = new Set<GenerationListener>();
  private currentStatus: ActiveGenerationStatus = 'pending';
  private assistantMessageId: string | null = null;
  private text = '';
  private terminal: TerminalEvent | undefined;
  private resolveSettled!: () => void;

  constructor(
    readonly conversationId: string,
    readonly userId: string,
    /** Called synchronously when the generation ends, before listeners see the terminal event. */
    private readonly onSettled: (generation: ChatGeneration) => void = () => undefined,
  ) {
    this.settled = new Promise((resolve) => (this.resolveSettled = resolve));
  }

  get signal(): AbortSignal {
    return this.abortController.signal;
  }

  /** Null while waiting for a provider slot (nothing stored yet). */
  get messageId(): string | null {
    return this.assistantMessageId;
  }

  get status(): ActiveGenerationStatus {
    return this.currentStatus;
  }

  /** Reply text accumulated so far (may be ahead of the throttled copy in the database). */
  get content(): string {
    return this.text;
  }

  get finished(): boolean {
    return this.terminal !== undefined;
  }

  /** Final status once finished, mirroring what is stored in the message row. */
  get outcome(): MessageStatus {
    if (!this.terminal) return this.currentStatus;
    if (this.terminal.event === 'done') return 'complete';
    return this.terminal.data.code === 'cancelled' ? 'cancelled' : 'error';
  }

  /** The provider accepted the request and both messages were stored. */
  accept(userMessage: MessageDto, start: ChatStreamEventMap['start']): void {
    if (this.terminal) return;
    this.assistantMessageId = start.messageId;
    this.publish({ event: 'user_message', data: userMessage });
    this.publish({ event: 'start', data: start });
  }

  emit(event: ReplyEvent): void {
    if (this.terminal) return;
    if (event.event !== 'stage_update' && !(event.event === 'status' && event.data.phase === 'planning')) {
      this.currentStatus = 'streaming';
    }
    if (event.event === 'delta') {
      this.text += event.data.text;
      const last = this.log.at(-1);
      if (last?.event === 'delta') {
        this.log[this.log.length - 1] = { event: 'delta', data: { text: last.data.text + event.data.text } };
        this.notify(event);
        return;
      }
    } else if (event.event === 'thinking') {
      const last = this.log.at(-1);
      if (last?.event === 'thinking' && last.data.blockId === event.data.blockId) {
        this.log[this.log.length - 1] = {
          event: 'thinking',
          data: { ...last.data, text: last.data.text + event.data.text },
        };
        this.notify(event);
        return;
      }
    }
    this.publish(event);
  }

  finish(event: TerminalEvent): void {
    if (this.terminal) return;
    this.terminal = event;
    this.log.push(event);
    this.onSettled(this);
    this.notify(event);
    this.listeners.clear();
    this.resolveSettled();
  }

  /** Explicit cancellation (never a client disconnect). Aborting frees the provider slot/GPU. */
  cancel(): void {
    this.abortController.abort();
  }

  /**
   * Replays the log synchronously (accumulated reply, then the terminal event if already finished)
   * and then forwards live events. Returns a function that stops listening.
   */
  subscribe(listener: GenerationListener): () => void {
    // Synchronous replay: nothing can be appended to the log while it runs.
    for (const event of this.log) listener(event);
    if (this.terminal) return () => undefined;
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private publish(event: ChatStreamEvent): void {
    this.log.push(event);
    this.notify(event);
  }

  private notify(event: ChatStreamEvent): void {
    // Snapshot: a listener subscribing from inside a callback must not also get this event live.
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(event);
      } catch {
        // A broken subscriber (e.g. a closed socket) must never affect the generation.
        this.listeners.delete(listener);
      }
    }
  }
}
