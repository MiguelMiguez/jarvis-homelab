/** Mirrors apps/api chat DTOs and the SSE contract of POST /conversations/:id/messages. */

import type { CursorPage } from './pagination.interface';

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';
export type ProviderLocality = 'local' | 'cloud';
export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'other';
/** One-way: standard -> sensitive (sensitive conversations never reach cloud providers). */
export type ConversationSensitivity = 'standard' | 'sensitive';

export const MESSAGE_MAX_CHARS = 8_000;
export const CONVERSATION_TITLE_MAX_LENGTH = 200;

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  provider: string | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  sensitivity: ConversationSensitivity;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ConversationDetail extends Conversation {
  /** Last 200 messages, oldest first. */
  messages: ChatMessage[];
}

export type ConversationPage = CursorPage<Conversation>;

export interface ListConversationsQuery {
  archived?: boolean;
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

export interface SendMessageRequest {
  content: string;
  provider?: string;
  model?: string;
  temperature?: number;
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

/** Event name -> payload, in emission order: user_message, start, (delta|tool_call|tool_result)*, done | error. */
export interface ChatStreamEvents {
  user_message: ChatMessage;
  start: { provider: string; model: string; locality: ProviderLocality };
  delta: { text: string };
  tool_call: ToolCallEventData;
  tool_result: ToolResultEventData;
  done: { messageId: string; usage: TokenUsage; finishReason: FinishReason };
  error: { code: string; message: string; retryable: boolean };
}
