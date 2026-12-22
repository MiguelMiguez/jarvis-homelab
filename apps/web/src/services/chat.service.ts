import type {
  ChatStreamEvents,
  Conversation,
  ConversationDetail,
  ConversationPage,
  CreateConversationRequest,
  ListConversationsQuery,
  SendMessageRequest,
  SseEvent,
  UpdateConversationRequest,
} from '../interfaces';
import { api } from './api';
import { postSse } from './sse';

/** apps/api ChatController (`/conversations/*`). Only the caller's own conversations. */

interface SignalOption {
  signal?: AbortSignal;
}

const conversationPath = (id: string) => `/conversations/${encodeURIComponent(id)}`;

export function listConversations(query: ListConversationsQuery = {}, options: SignalOption = {}): Promise<ConversationPage> {
  return api.get<ConversationPage>('/conversations', {
    ...options,
    query: { archived: query.archived, limit: query.limit, cursor: query.cursor },
  });
}

export function getConversation(id: string, options: SignalOption = {}): Promise<ConversationDetail> {
  return api.get<ConversationDetail>(conversationPath(id), options);
}

export function createConversation(body: CreateConversationRequest = {}): Promise<Conversation> {
  return api.post<Conversation>('/conversations', body);
}

/** Rename, archive/restore, or mark sensitive (one-way). */
export function updateConversation(id: string, body: UpdateConversationRequest): Promise<Conversation> {
  return api.patch<Conversation>(conversationPath(id), body);
}

/**
 * Sends a message and streams the assistant reply (SSE). Requests refused before generation
 * (404, 409 busy/archived, 403 sensitive_data_blocked, 429 rate_limited/budget_exceeded) reject
 * with ApiError; failures during generation arrive as an `error` event.
 */
export function streamMessage(
  conversationId: string,
  request: SendMessageRequest,
  options: { signal?: AbortSignal; onEvent: (event: SseEvent<ChatStreamEvents>) => void; onOpen?: () => void },
): Promise<void> {
  return postSse<ChatStreamEvents>(`${conversationPath(conversationId)}/messages`, {
    body: request,
    ...options,
  });
}
