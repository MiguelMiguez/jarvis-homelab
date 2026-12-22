import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, Conversation, ProviderLocality } from '../../interfaces';
import { isAbortError } from '../../services/api';
import { getConversation, streamMessage } from '../../services/chat.service';
import { getErrorMessage } from '../../utils/errors';
import { CHAT_ERROR_MESSAGES } from './chatErrors';

export type PendingReplyStatus = 'connecting' | 'streaming' | 'error' | 'cancelled';

export interface ToolActivityItem {
  callId: string;
  toolId: string;
  status: 'running' | 'succeeded' | 'pending_approval' | 'failed';
  approvalId?: string;
  message?: string;
}

/** The assistant reply being generated (or the last one that failed / was cancelled). */
export interface PendingReply {
  content: string;
  status: PendingReplyStatus;
  error?: string;
  provider?: string;
  model?: string;
  locality?: ProviderLocality;
  toolActivity?: ToolActivityItem[];
}

export interface SendOptions {
  provider?: string;
  model?: string;
}

/**
 * Messages of one conversation plus the streaming reply. The partial answer is kept on screen
 * when the stream fails or is cancelled, but it is not stored by the API (marked as such).
 */
export function useChatThread(conversationId: string | undefined) {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingReply | null>(null);
  /** User text shown until the server echoes it (`user_message`), or restored on refusal. */
  const [optimisticUser, setOptimisticUser] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const streamController = useRef<AbortController | null>(null);
  /** Conversation currently streaming: navigating to it (after creating it) must not reload. */
  const streamingId = useRef<string | null>(null);

  useEffect(() => {
    if (conversationId && conversationId === streamingId.current) return;
    // Switching conversation stops a reply in progress; its late callbacks are ignored (stale).
    streamController.current?.abort();
    streamController.current = null;
    streamingId.current = null;
    const controller = new AbortController();

    Promise.resolve()
      .then(() => {
        setPending(null);
        setOptimisticUser(null);
        setError(null);
        if (!conversationId) {
          setConversation(null);
          setMessages([]);
          return;
        }
        setLoading(true);
        return getConversation(conversationId, { signal: controller.signal }).then((detail) => {
          const { messages: loaded, ...rest } = detail;
          setConversation(rest);
          setMessages(loaded);
        });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || isAbortError(reason)) return;
        setError(getErrorMessage(reason, { byStatus: { 404: 'La conversación no existe.' } }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [conversationId, nonce]);

  // Leaving the screen stops the generation (the API aborts and frees the GPU).
  useEffect(() => () => streamController.current?.abort(), []);

  /** Streams a reply into `targetId`. Resolves false when the API refused before generating. */
  const send = useCallback(async (targetId: string, content: string, options: SendOptions = {}): Promise<boolean> => {
    streamController.current?.abort();
    const controller = new AbortController();
    streamController.current = controller;
    streamingId.current = targetId;

    let text = '';
    let started: Pick<PendingReply, 'provider' | 'model' | 'locality'> = {};
    let toolActivity: ToolActivityItem[] = [];
    let settled = false;
    setOptimisticUser(content);
    setPending({ content: '', status: 'connecting' });

    try {
      await streamMessage(
        targetId,
        { content, provider: options.provider || undefined, model: options.model || undefined },
        {
          signal: controller.signal,
          onEvent: (event) => {
            switch (event.event) {
              case 'user_message':
                setMessages((current) => [...current, event.data]);
                setOptimisticUser(null);
                break;
              case 'start':
                started = event.data;
                setPending({ content: text, status: 'streaming', toolActivity, ...started });
                break;
              case 'tool_call':
                toolActivity = [
                  ...toolActivity,
                  { callId: event.data.callId, toolId: event.data.toolId, status: 'running' },
                ];
                setPending({ content: text, status: 'streaming', toolActivity, ...started });
                break;
              case 'tool_result':
                toolActivity = toolActivity.map((item) =>
                  item.callId === event.data.callId
                    ? {
                        ...item,
                        status: event.data.status,
                        approvalId: event.data.approvalId,
                        message: event.data.message,
                      }
                    : item,
                );
                setPending({ content: text, status: 'streaming', toolActivity, ...started });
                break;
              case 'delta':
                text += event.data.text;
                setPending({ content: text, status: 'streaming', toolActivity, ...started });
                break;
              case 'done':
                settled = true;
                setMessages((current) => [
                  ...current,
                  {
                    id: event.data.messageId,
                    role: 'assistant',
                    content: text,
                    provider: started.provider ?? null,
                    model: started.model ?? null,
                    promptTokens: event.data.usage.promptTokens,
                    completionTokens: event.data.usage.completionTokens,
                    createdAt: new Date().toISOString(),
                  },
                ]);
                setPending(null);
                break;
              case 'error':
                settled = true;
                setPending({
                  content: text,
                  status: 'error',
                  error: CHAT_ERROR_MESSAGES.byCode?.[event.data.code] ?? event.data.message,
                  toolActivity,
                  ...started,
                });
                break;
            }
          },
        },
      );
      if (!settled) {
        setPending({ content: text, status: 'error', error: 'La respuesta se interrumpió antes de terminar.', ...started });
      }
      return true;
    } catch (reason) {
      if (streamController.current !== controller) return true; // superseded or navigated away
      if (isAbortError(reason)) {
        setPending((current) => (current ? { ...current, content: text, status: 'cancelled' } : null));
        return true;
      }
      // Refused before generating: nothing was stored. Keep the draft visible as failed.
      setPending({ content: '', status: 'error', error: getErrorMessage(reason, CHAT_ERROR_MESSAGES) });
      return false;
    } finally {
      if (streamController.current === controller) streamController.current = null;
      if (streamingId.current === targetId) streamingId.current = null;
    }
  }, []);

  const cancel = useCallback(() => streamController.current?.abort(), []);
  const dismissPending = useCallback(() => {
    setPending(null);
    setOptimisticUser(null);
  }, []);
  const reload = useCallback(() => setNonce((value) => value + 1), []);

  const isStreaming = pending?.status === 'connecting' || pending?.status === 'streaming';

  return {
    conversation,
    setConversation,
    messages,
    loading,
    error,
    reload,
    pending,
    optimisticUser,
    isStreaming,
    send,
    cancel,
    dismissPending,
  };
}
