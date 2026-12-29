import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, Conversation, SendReplyOptions } from '../../interfaces';
import { isAbortError } from '../../services/api';
import { getConversation } from '../../services/chat.service';
import { getErrorMessage } from '../../utils/errors';
import { useChatGeneration } from '../useChatGeneration';
import { isGenerationActive } from './chatGenerationReducer';
import { buildThreadView } from './chatThreadView';

const LIVE_POLL_MS = 4_000;

function isSameActiveGeneration(
  a: Conversation['activeGeneration'],
  b: Conversation['activeGeneration'],
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.messageId === b.messageId && a.status === b.status;
}

function isSameConversation(a: Conversation | null, b: Conversation): boolean {
  if (!a) return false;
  return (
    a.id === b.id &&
    a.updatedAt === b.updatedAt &&
    a.title === b.title &&
    a.summary === b.summary &&
    a.sensitivity === b.sensitivity &&
    isSameActiveGeneration(a.activeGeneration, b.activeGeneration)
  );
}

function isSameMessages(prev: ChatMessage[], next: ChatMessage[]): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.id !== b.id ||
      a.status !== b.status ||
      a.content !== b.content ||
      (a.trace?.toolCalls.length ?? 0) !== (b.trace?.toolCalls.length ?? 0) ||
      (a.trace?.totalSteps ?? 0) !== (b.trace?.totalSteps ?? 0)
    ) {
      return false;
    }
  }
  return true;
}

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
  const silentController = useRef<AbortController | null>(null);
  const isStreaming = isGenerationActive(generation);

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

  const silentRefresh = useCallback(() => {
    if (!conversationId || isStreaming || document.visibilityState !== 'visible') return;
    silentController.current?.abort();
    const controller = new AbortController();
    silentController.current = controller;
    getConversation(conversationId, { signal: controller.signal })
      .then((detail) => {
        if (controller.signal.aborted) return;
        const { messages, ...rest } = detail;
        setConversation((prev) => (isSameConversation(prev, rest) ? prev : rest));
        setStored((prev) => (isSameMessages(prev, messages) ? prev : messages));
        if (rest.activeGeneration) resume(conversationId);
      })
      .catch(() => {
        // Silent background poll: keep current thread state on transient errors.
      });
  }, [conversationId, isStreaming, resume]);

  useEffect(() => {
    if (!conversationId || loading || isStreaming) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') silentRefresh();
    };
    const timer = window.setInterval(silentRefresh, LIVE_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      silentController.current?.abort();
    };
  }, [conversationId, loading, isStreaming, silentRefresh]);

  return {
    conversation,
    setConversation,
    adopt,
    messages: view.messages,
    loading,
    error,
    reload,
    silentRefresh,
    pending: view.pending,
    optimisticUser: view.optimisticUser,
    isStreaming,
    cancelling: generation?.cancelling ?? false,
    send: sendReply,
    cancel,
    dismissPending,
  };
}
