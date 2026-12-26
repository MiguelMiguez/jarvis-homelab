/**
 * Mirrors apps/api chat DTOs and the SSE contract of POST /conversations/:id/messages and
 * GET /conversations/:id/generation/stream (ADR-0025: generation runs server-side).
 */

import type { CursorPage } from './pagination.interface';

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';
export type ProviderLocality = 'local' | 'cloud';
export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'other';
/** One-way: standard -> sensitive (sensitive conversations never reach cloud providers). */
export type ConversationSensitivity = 'standard' | 'sensitive';

export const MESSAGE_MAX_CHARS = 8_000;
export const CONVERSATION_TITLE_MAX_LENGTH = 200;

/**
 * Persisted message state (ADR-0025). User messages are always `complete`; assistant replies go
 * pending → streaming → complete | error | cancelled.
 */
export type MessageStatus = 'pending' | 'streaming' | 'complete' | 'error' | 'cancelled';
/** Status of a generation still running server-side. */
export type ActiveGenerationStatus = 'pending' | 'streaming';

/** `errorCode` of a reply interrupted by an API restart. */
export const INTERRUPTED_ERROR_CODE = 'interrupted';
/** `error.code` of the stream (and `errorCode` of the message) after POST …/generation/cancel. */
export const CANCELLED_ERROR_CODE = 'cancelled';

export interface ChatMessage {
  id: string;
  role: MessageRole;
  /** For pending/streaming replies: the text generated so far. */
  content: string;
  status: MessageStatus;
  /** error/cancelled: LlmError code, `interrupted` (API restart) or `cancelled`. */
  errorCode: string | null;
  errorMessage: string | null;
  provider: string | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  createdAt: string;
}

/** Reply being generated server-side right now (resume with GET …/generation/stream). */
export interface ActiveGeneration {
  /** null while waiting for a provider slot (nothing stored yet). */
  messageId: string | null;
  status: ActiveGenerationStatus;
}

export interface Conversation {
  id: string;
  title: string;
  sensitivity: ConversationSensitivity;
  summary: string | null;
  summaryUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  activeGeneration: ActiveGeneration | null;
}

/** Row of GET /conversations. */
export interface ConversationListEntry extends Conversation {
  /** Status of the latest assistant message (null = none yet). */
  lastAssistantStatus: MessageStatus | null;
}

export interface ConversationDetail extends Conversation {
  /** Last 200 messages, oldest first. */
  messages: ChatMessage[];
}

export type ConversationPage = CursorPage<ConversationListEntry>;

/** POST …/generation/cancel (200). 204 = nothing active. */
export interface GenerationCancelResult {
  messageId: string | null;
  status: MessageStatus;
}

export interface ListConversationsQuery {
  archived?: boolean;
  q?: string;
  /** 1..100, default 20. */
  limit?: number;
  cursor?: string;
}

export interface CreateConversationRequest {
  title?: string;
  sensitivity?: ConversationSensitivity;
}

export interface UpdateConversationRequest {
  title?: string;
  sensitivity?: ConversationSensitivity;
  archived?: boolean;
}

export interface AgentInfo {
  id: string;
  name: string;
  description: string;
  maxSteps: number;
  toolIds: string[];
}

export interface SendMessageRequest {
  content: string;
  provider?: string;
  model?: string;
  temperature?: number;
  agentId?: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface ToolCallEventData {
  callId: string;
  toolId: string;
  arguments: Record<string, unknown>;
}

export interface ToolResultEventData {
  callId: string;
  toolId: string;
  status: 'succeeded' | 'pending_approval' | 'failed';
  invocationId?: string;
  approvalId?: string;
  expiresAt?: string;
  errorCode?: string;
  message?: string;
}

export interface StreamStartEventData {
  provider: string;
  model: string;
  locality: ProviderLocality;
  /** Assistant message being generated (additive field, ADR-0025). */
  messageId?: string;
  agentId?: string;
  agentName?: string;
}

/**
 * Event name -> payload, in emission order: user_message, start, (delta|tool_call|tool_result)*, done | error.
 * Shared by POST …/messages and GET …/generation/stream (whose replay merges consecutive deltas).
 */
export interface ChatStreamEvents {
  user_message: ChatMessage;
  start: StreamStartEventData;
  delta: { text: string };
  tool_call: ToolCallEventData;
  tool_result: ToolResultEventData;
  done: { messageId: string; usage: TokenUsage; finishReason: FinishReason };
  error: { code: string; message: string; retryable: boolean };
}
