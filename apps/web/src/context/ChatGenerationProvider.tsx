import { useCallback, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react';
import { CHAT_ERROR_MESSAGES, GENERATION_IN_PROGRESS_CODE, STREAM_LOST_MESSAGE } from '../hooks/chat/chatErrors';
import { chatGenerationReducer, initialChatGenerationState, isGenerationActive } from '../hooks/chat/chatGenerationReducer';
import { useNotification } from '../hooks/useNotification';
import type {
  ChatGenerationContextValue,
  ChatStreamEvents,
  SendReplyOptions,
  SseEvent,
} from '../interfaces';
import { isAbortError, isApiError } from '../services/api';
import { cancelGeneration, resumeGeneration, streamMessage } from '../services/chat.service';
import { getErrorMessage } from '../utils/errors';
import { ChatGenerationContext } from './ChatGenerationContext';
import { persistUnread, readStoredUnread } from './chatUnreadStorage';

/** Reconnection attempts after a reply stream dropped (the server keeps generating meanwhile). */
const MAX_RESUME_ATTEMPTS = 3;
const RESUME_RETRY_BASE_MS = 1500;

interface StreamCallbacks {
  signal: AbortSignal;
  onEvent: (event: SseEvent<ChatStreamEvents>) => void;
  onOpen: () => void;
}

type StreamOutcome =
  /** `done`/`error` received. */
  | { kind: 'ended' }
  /** 204: nothing running server-side. */
  | { kind: 'idle' }
  /** The connection ended (or failed) after opening, without the final event. */
  | { kind: 'lost' }
  /** Failed before the stream opened (API refusal or network error). */
  | { kind: 'refused'; reason: unknown }
  /** Aborted locally (provider unmounted or superseded). */
  | { kind: 'aborted' };

interface ChatGenerationProviderProps {
  children: ReactNode;
}

/**
 * App-level owner of the chat reply streams, one per conversation (ADR-0025: replies are generated
 * server-side, independent of the HTTP connection). Mounted above the routes so changing
 * conversation or page never aborts nor discards a reply: each stream keeps updating its own
 * conversation entry. Unmounting (logout) only closes the connections; the server continues.
 */
export const ChatGenerationProvider = ({ children }: ChatGenerationProviderProps) => {
  const notification = useNotification();
  const [state, dispatch] = useReducer(chatGenerationReducer, undefined, () =>
    initialChatGenerationState(readStoredUnread()),
  );
  const stateRef = useRef(state);
  const streams = useRef(new Map<string, AbortController>());
  /** Stop requested before the server registered the generation (cancel answered 204). */
  const cancelWhenStarted = useRef(new Set<string>());
  const resumeAttempts = useRef(new Map<string, number>());
  const retryTimers = useRef(new Map<string, number>());
  const resumeRef = useRef<(conversationId: string) => void>(() => undefined);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    persistUnread(Object.keys(state.unread));
  }, [state.unread]);

  useEffect(() => {
    const active = streams.current;
    const timers = retryTimers.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      active.clear();
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const clearRetry = useCallback((conversationId: string) => {
    const timer = retryTimers.current.get(conversationId);
    if (timer !== undefined) window.clearTimeout(timer);
    retryTimers.current.delete(conversationId);
  }, []);

  /** Runs one stream for a conversation, replacing any previous one of the same conversation. */
  const runStream = useCallback(
    async (conversationId: string, start: (callbacks: StreamCallbacks) => Promise<boolean>): Promise<StreamOutcome> => {
      streams.current.get(conversationId)?.abort();
      const controller = new AbortController();
      streams.current.set(conversationId, controller);
      const isCurrent = () => streams.current.get(conversationId) === controller;
      let opened = false;
      let terminal = false;

      const onEvent = (event: SseEvent<ChatStreamEvents>) => {
        if (!isCurrent()) return;
        if (event.event === 'done' || event.event === 'error') terminal = true;
        dispatch({ type: 'event', conversationId, event });
        if ((event.event === 'user_message' || event.event === 'start') && cancelWhenStarted.current.delete(conversationId)) {
          void cancelGeneration(conversationId).catch(() => undefined);
        }
      };

      try {
        const markOpened = () => {
          opened = true;
        };
        const streamed = await start({ signal: controller.signal, onEvent, onOpen: markOpened });
        if (!isCurrent()) return { kind: 'aborted' };
        if (!streamed) return { kind: 'idle' };
        return terminal ? { kind: 'ended' } : { kind: 'lost' };
      } catch (reason) {
        if (controller.signal.aborted || isAbortError(reason) || !isCurrent()) return { kind: 'aborted' };
        if (terminal) return { kind: 'ended' };
        return opened ? { kind: 'lost' } : { kind: 'refused', reason };
      } finally {
        if (isCurrent()) streams.current.delete(conversationId);
      }
    },
    [],
  );

  /** Retries attaching after a dropped connection; gives up with a visible error. */
  const scheduleReconnect = useCallback(
    (conversationId: string, reason?: unknown) => {
      const attempts = (resumeAttempts.current.get(conversationId) ?? 0) + 1;
      const clientError = isApiError(reason) && reason.status >= 400 && reason.status < 500;
      if (attempts > MAX_RESUME_ATTEMPTS || clientError) {
        resumeAttempts.current.delete(conversationId);
        const error = clientError ? getErrorMessage(reason, CHAT_ERROR_MESSAGES) : STREAM_LOST_MESSAGE;
        dispatch({ type: 'stream_lost', conversationId, error });
        return;
      }
      resumeAttempts.current.set(conversationId, attempts);
      clearRetry(conversationId);
      const timer = window.setTimeout(() => {
        retryTimers.current.delete(conversationId);
        // Cancelled or finished meanwhile: nothing to reattach to.
        if (isGenerationActive(stateRef.current.generations[conversationId])) resumeRef.current(conversationId);
      }, RESUME_RETRY_BASE_MS * attempts);
      retryTimers.current.set(conversationId, timer);
    },
    [clearRetry],
  );

  const resume = useCallback(
    (conversationId: string) => {
      if (streams.current.has(conversationId)) return;
      clearRetry(conversationId);
      dispatch({ type: 'resume_started', conversationId });
      void runStream(conversationId, (callbacks) => resumeGeneration(conversationId, callbacks)).then((outcome) => {
        switch (outcome.kind) {
          case 'ended':
            resumeAttempts.current.delete(conversationId);
            break;
          case 'idle':
            resumeAttempts.current.delete(conversationId);
            cancelWhenStarted.current.delete(conversationId);
            dispatch({ type: 'resume_idle', conversationId });
            break;
          case 'lost':
            scheduleReconnect(conversationId);
            break;
          case 'refused':
            scheduleReconnect(conversationId, outcome.reason);
            break;
          default:
            break;
        }
      });
    },
    [clearRetry, runStream, scheduleReconnect],
  );

  useEffect(() => {
    resumeRef.current = resume;
  }, [resume]);

  const send = useCallback(
    async (conversationId: string, content: string, options: SendReplyOptions = {}): Promise<boolean> => {
      clearRetry(conversationId);
      resumeAttempts.current.delete(conversationId);
      cancelWhenStarted.current.delete(conversationId);
      dispatch({ type: 'send_started', conversationId, content });

      const outcome = await runStream(conversationId, (callbacks) =>
        streamMessage(
          conversationId,
          {
            content,
            provider: options.provider || undefined,
            model: options.model || undefined,
            agentId: options.agentId && options.agentId !== 'auto' ? options.agentId : undefined,
            ...(options.think !== undefined && { think: options.think }),
          },
          callbacks,
        ).then(() => true),
      );
      if (outcome.kind === 'lost') {
        resume(conversationId); // the reply keeps generating server-side: reattach
        return true;
      }
      if (outcome.kind !== 'refused') return true;

      // Refused before generating: nothing was stored. The draft is restored by the reducer.
      const { reason } = outcome;
      const errorCode = isApiError(reason) ? reason.code : undefined;
      const error = getErrorMessage(reason, CHAT_ERROR_MESSAGES);
      dispatch({ type: 'send_refused', conversationId, content, error, errorCode });
      if (errorCode === GENERATION_IN_PROGRESS_CODE) {
        // Another tab (or a previous page load) is generating here: show it and keep send disabled.
        notification.warning(error);
        resume(conversationId);
      }
      return false;
    },
    [clearRetry, notification, resume, runStream],
  );

  const cancel = useCallback(
    async (conversationId: string) => {
      const generation = stateRef.current.generations[conversationId];
      if (!generation || !isGenerationActive(generation) || generation.cancelling) return;
      dispatch({ type: 'cancel_requested', conversationId });
      try {
        const result = await cancelGeneration(conversationId);
        const watching = streams.current.has(conversationId);
        if (result === null) {
          // Nothing registered yet: the message may still be on its way → cancel once it starts.
          if (watching && generation.origin === 'send' && !generation.userMessage) {
            cancelWhenStarted.current.add(conversationId);
          } else if (!watching) {
            dispatch({ type: 'resume_idle', conversationId });
          }
          return;
        }
        // A watching stream delivers the final `error` (code cancelled) or `done` if it won the race.
        if (watching) return;
        if (result.status === 'cancelled') dispatch({ type: 'cancel_confirmed', conversationId });
        else if (result.status === 'pending' || result.status === 'streaming') resume(conversationId);
        else dispatch({ type: 'resume_idle', conversationId });
      } catch (reason) {
        dispatch({ type: 'cancel_failed', conversationId });
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo detener la respuesta.' }));
      }
    },
    [notification, resume],
  );

  const open = useCallback((conversationId: string | null) => dispatch({ type: 'open', conversationId }), []);
  const leave = useCallback((conversationId: string | null) => dispatch({ type: 'leave', conversationId }), []);
  const dismiss = useCallback((conversationId: string) => dispatch({ type: 'dismiss', conversationId }), []);
  const setDraft = useCallback((key: string, value: string) => dispatch({ type: 'set_draft', key, value }), []);

  const value = useMemo<ChatGenerationContextValue>(
    () => ({ state, send, resume, cancel, open, leave, dismiss, setDraft }),
    [state, send, resume, cancel, open, leave, dismiss, setDraft],
  );

  return <ChatGenerationContext.Provider value={value}>{children}</ChatGenerationContext.Provider>;
};
