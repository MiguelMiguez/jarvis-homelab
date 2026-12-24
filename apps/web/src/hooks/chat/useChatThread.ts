import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, Conversation, SendReplyOptions } from '../../interfaces';
import { isAbortError } from '../../services/api';
import { getConversation } from '../../services/chat.service';
import { getErrorMessage } from '../../utils/errors';
import { useChatGeneration } from '../useChatGeneration';
import { isGenerationActive } from './chatGenerationReducer';
import { buildThreadView } from './chatThreadView';

/**
 * Messages of one conversation merged with its live reply from the app-level store
 * (ChatGenerationProvider). Switching conversation never stops nor loses a reply: the store keeps
 * streaming it; this hook only decides what to show for `conversationId`. Opening a conversation
 * whose reply is generating server-side (reload, another tab) reattaches to it.
 */
export function useChatThread(conversationId: string | undefined) {
  const { state, open, leave, resume, send, cancel: cancelGeneration, dismiss } = useChatGeneration();
  const generation = conversationId ? state.generations[conversationId] : undefined;
  const refreshKey = conversationId ? (state.refresh[conversationId] ?? 0) : 0;

  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [stored, setStored] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  /** Conversation just created by this screen: it is empty, so navigating to it must not reload. */
  const adopted = useRef<string | null>(null);

  // Marks the conversation as open (clears its "new reply" marker) while it is on screen.
  useEffect(() => {
    const id = conversationId ?? null;
    open(id);
    return () => leave(id);
  }, [conversationId, open, leave]);

  useEffect(() => {
    const controller = new AbortController();

    Promise.resolve()
      .then(() => {
        setError(null);
        if (!conversationId) {
          setConversation(null);
          setStored([]);
          return;
        }
        if (adopted.current === conversationId) {
          adopted.current = null;
          setStored([]);
          return;
        }
        setLoading(true);
        return getConversation(conversationId, { signal: controller.signal }).then((detail) => {
          const { messages, ...rest } = detail;
          setConversation(rest);
          setStored(messages);
          // Generating server-side and not streamed by this tab (e.g. after a reload): reattach.
          if (rest.activeGeneration) resume(conversationId);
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
  }, [conversationId, nonce, refreshKey, resume]);

  const view = useMemo(() => buildThreadView(stored, generation), [stored, generation]);

  /** Shows a conversation created by this screen without fetching it (it has no messages yet). */
  const adopt = useCallback((created: Conversation) => {
    adopted.current = created.id;
    setConversation(created);
    setStored([]);
  }, []);

  const sendReply = useCallback(
    (targetId: string, content: string, options: SendReplyOptions = {}) => send(targetId, content, options),
    [send],
  );
  const cancel = useCallback(() => {
    if (conversationId) void cancelGeneration(conversationId);
  }, [conversationId, cancelGeneration]);
  const dismissPending = useCallback(() => {
    if (conversationId) dismiss(conversationId);
  }, [conversationId, dismiss]);
  const reload = useCallback(() => setNonce((value) => value + 1), []);

  return {
    conversation,
    setConversation,
    adopt,
    messages: view.messages,
    loading,
    error,
    reload,
    pending: view.pending,
    optimisticUser: view.optimisticUser,
    isStreaming: isGenerationActive(generation),
    cancelling: generation?.cancelling ?? false,
    send: sendReply,
    cancel,
    dismissPending,
  };
}
