import type {
  ChatStreamEvents,
  Conversation,
  ConversationDetail,
  ConversationPage,
  CreateConversationRequest,
  GenerationCancelResult,
  ListConversationsQuery,
  SendMessageRequest,
  SseEvent,
  UpdateConversationRequest,
} from '../interfaces';
import { api } from './api';
import { getSse, postSse } from './sse';

/** apps/api ChatController (`/conversations/*`). Only the caller's own conversations. */

interface SignalOption {
  signal?: AbortSignal;
}

const conversationPath = (id: string) => `/conversations/${encodeURIComponent(id)}`;

export function listConversations(query: ListConversationsQuery = {}, options: SignalOption = {}): Promise<ConversationPage> {
  return api.get<ConversationPage>('/conversations', {
    ...options,
    query: { archived: query.archived, q: query.q, limit: query.limit, cursor: query.cursor },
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
 * (404, 409 conversation_archived / generation_in_progress, 403 sensitive_data_blocked,
 * 429 too_many_generations / rate_limited / budget_exceeded) reject with ApiError; failures during
 * generation arrive as an `error` event. Aborting `signal` only stops watching: the reply keeps
 * generating server-side (ADR-0025) — stop it with cancelGeneration().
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

/**
 * Attaches to the generation running for a conversation: replays what was produced so far (same
 * events as streamMessage, consecutive deltas merged) and continues live until done/error.
 * Resolves false when nothing is active (204).
 */
export function resumeGeneration(
  conversationId: string,
  options: { signal?: AbortSignal; onEvent: (event: SseEvent<ChatStreamEvents>) => void; onOpen?: () => void },
): Promise<boolean> {
  return getSse<ChatStreamEvents>(`${conversationPath(conversationId)}/generation/stream`, options);
}

/** Generates and persists a rolling summary of the conversation (indexes locally into RAG). */
export function summarizeConversation(id: string): Promise<Conversation> {
  return api.post<Conversation>(`${conversationPath(id)}/summarize`);
}

/**
 * Stops the generation of a conversation (frees the provider). Resolves null when nothing was
 * active (204). Watchers then receive `error` with code `cancelled`.
 */
export async function cancelGeneration(conversationId: string): Promise<GenerationCancelResult | null> {
  const result = await api.post<GenerationCancelResult | undefined>(`${conversationPath(conversationId)}/generation/cancel`);
  return result ?? null;
}
