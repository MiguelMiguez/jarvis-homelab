/**
 * Client-side state of chat replies generated server-side (ADR-0025). The app-level
 * ChatGenerationProvider keeps one entry per conversation so switching conversation or page never
 * loses a reply in progress; the chat screen only renders the entry of the open conversation.
 */

import type {
  ChatMessage,
  ChatStreamEvents,
  ContextThreadingTrace,
  ExecutionPlanTrace,
  GenerationLiveStatus,
  MessageExecutionTrace,
  ProviderLocality,
  RoutingDecisionTrace,
  ThinkingBlockTrace,
} from './chat.interface';
import type { SseEvent } from './sse.interface';

export type ToolActivityStatus = 'running' | 'succeeded' | 'pending_approval' | 'failed';

export interface ToolActivityItem {
  callId: string;
  toolId: string;
  status: ToolActivityStatus;
  arguments?: Record<string, unknown>;
  stageId?: string;
  step?: number;
  durationMs?: number;
  invocationId?: string;
  approvalId?: string;
  errorCode?: string;
  message?: string;
  resultPreview?: string;
}

/**
 * Lifecycle of one reply as seen by this tab:
 * connecting (request sent / resuming) → streaming → done | error | cancelled.
 */
export type GenerationPhase = 'connecting' | 'streaming' | 'done' | 'error' | 'cancelled';
/** `send`: this tab posted the message. `resume`: attached to a generation already running. */
export type GenerationOrigin = 'send' | 'resume';

export interface ConversationGeneration {
  conversationId: string;
  phase: GenerationPhase;
  origin: GenerationOrigin;
  /** Assistant text accumulated so far (a resume replay starts again from empty). */
  content: string;
  provider?: string;
  model?: string;
  locality?: ProviderLocality;
  agentId?: string;
  agentName?: string;
  /** Assistant message id, known from `start` (or `done`). */
  messageId?: string;
  routing?: RoutingDecisionTrace;
  context?: ContextThreadingTrace;
  plan?: ExecutionPlanTrace;
  liveStatus?: GenerationLiveStatus;
  thinkingBlocks?: ThinkingBlockTrace[];
  finalTrace?: MessageExecutionTrace;
  toolActivity: ToolActivityItem[];
  /** User message echoed by the server (`user_message`). */
  userMessage: ChatMessage | null;
  /** User text shown until the server echoes it, or kept (as failed) when the API refused it. */
  optimisticUser: string | null;
  /** The API refused the message before generating: nothing was stored. */
  refused: boolean;
  /** User-facing error (phase error/cancelled). */
  error?: string;
  errorCode?: string;
  /** Assistant message built from `done`, shown until the thread reloads from the API. */
  completedMessage?: ChatMessage;
  /** POST …/generation/cancel requested and not confirmed yet. */
  cancelling: boolean;
}

/** Conversation key of the composer draft for /chat (conversation not created yet). */
export const NEW_CONVERSATION_DRAFT_KEY = '__new__';

export interface ChatGenerationState {
  /** One entry per conversation with a live or recently finished reply. */
  generations: Readonly<Record<string, ConversationGeneration>>;
  /** Conversations whose reply finished while another one was open. */
  unread: Readonly<Record<string, true>>;
  /** Unsent composer text per conversation (NEW_CONVERSATION_DRAFT_KEY for /chat). */
  drafts: Readonly<Record<string, string>>;
  /** Conversation currently open in the chat screen (null elsewhere). */
  viewing: string | null;
  /**
   * Per conversation: bumped when the persisted thread changed without this tab seeing the final
   * events (e.g. the stream dropped and the generation ended meanwhile) → reload the detail.
   */
  refresh: Readonly<Record<string, number>>;
  /** Bumped every time a reply ends (done/error/cancelled/vanished) → the list can reload. */
  settledCount: number;
}

export type ChatGenerationAction =
  | { type: 'send_started'; conversationId: string; content: string }
  | { type: 'send_refused'; conversationId: string; content: string; error: string; errorCode?: string }
  | { type: 'resume_started'; conversationId: string }
  /** GET …/generation/stream answered 204: nothing running anymore. */
  | { type: 'resume_idle'; conversationId: string }
  | { type: 'event'; conversationId: string; event: SseEvent<ChatStreamEvents> }
  /** The connection ended without done/error (network drop): the server keeps generating. */
  | { type: 'stream_lost'; conversationId: string; error: string }
  | { type: 'cancel_requested'; conversationId: string }
  | { type: 'cancel_failed'; conversationId: string }
  /** Cancel confirmed but no stream is attached to deliver the final `error` event. */
  | { type: 'cancel_confirmed'; conversationId: string }
  | { type: 'open'; conversationId: string | null }
  | { type: 'leave'; conversationId: string | null }
  | { type: 'dismiss'; conversationId: string }
  | { type: 'set_draft'; key: string; value: string };

export interface SendReplyOptions {
  provider?: string;
  model?: string;
  agentId?: string;
  think?: boolean;
}

/** The assistant reply being rendered for the open conversation. */
export type PendingReplyStatus = 'connecting' | 'streaming' | 'error' | 'cancelled';

export interface PendingReply {
  content: string;
  status: PendingReplyStatus;
  error?: string;
  provider?: string;
  model?: string;
  locality?: ProviderLocality;
  agentName?: string;
  toolActivity?: ToolActivityItem[];
  liveStatus?: GenerationLiveStatus;
  liveTrace?: MessageExecutionTrace;
  startedAt?: string;
  /** Attached to a generation started elsewhere (reload, another tab). */
  resumed?: boolean;
  /** Stop requested, waiting for the server to confirm. */
  cancelling?: boolean;
  /** The API refused the message before generating (nothing stored): shown on the user text. */
  refused?: boolean;
}

/** Visible per-conversation state in the conversation list. */
export type ConversationActivityKind = 'generating' | 'awaiting_approval' | 'unread' | 'error' | 'cancelled';

export interface ConversationActivity {
  kind: ConversationActivityKind;
  label: string;
}

export interface ChatGenerationContextValue {
  state: ChatGenerationState;
  /** Posts the message and streams the reply into the store. Resolves false if the API refused it. */
  send: (conversationId: string, content: string, options?: SendReplyOptions) => Promise<boolean>;
  /** Attaches to a generation running server-side (no-op if this tab already streams it). */
  resume: (conversationId: string) => void;
  /** POST …/generation/cancel; the stream then ends with `error` code `cancelled`. */
  cancel: (conversationId: string) => Promise<void>;
  /** The chat screen opened this conversation: clears unread and finished entries. */
  open: (conversationId: string | null) => void;
  leave: (conversationId: string | null) => void;
  dismiss: (conversationId: string) => void;
  setDraft: (key: string, value: string) => void;
}
