import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Conversation,
  ConversationListEntry,
  CreateConversationRequest,
  UpdateConversationRequest,
} from '../../interfaces';
import { isAbortError } from '../../services/api';
import { createConversation, listConversations, updateConversation } from '../../services/chat.service';
import { getErrorMessage } from '../../utils/errors';

const PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 250;
const LIVE_POLL_MS = 4_000;

function isSameActiveGeneration(
  a: ConversationListEntry['activeGeneration'],
  b: ConversationListEntry['activeGeneration'],
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.messageId === b.messageId && a.status === b.status;
}

function isSameListEntry(a: ConversationListEntry, b: ConversationListEntry): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.updatedAt === b.updatedAt &&
    a.sensitivity === b.sensitivity &&
    isSameActiveGeneration(a.activeGeneration, b.activeGeneration) &&
    a.lastAssistantStatus === b.lastAssistantStatus
  );
}

function mergeFirstPage(current: ConversationListEntry[], fresh: ConversationListEntry[]): ConversationListEntry[] {
  const freshIds = new Set(fresh.map((item) => item.id));
  const merged = [...fresh, ...current.filter((item) => !freshIds.has(item.id))];
  if (merged.length === current.length && merged.every((item, idx) => isSameListEntry(item, current[idx]!))) {
    return current;
  }
  return merged;
}

/** Create/update answer a ConversationDto: keep the list-only field of the row it replaces. */
function toListEntry(conversation: Conversation, previous?: ConversationListEntry): ConversationListEntry {
  return { ...conversation, lastAssistantStatus: previous?.lastAssistantStatus ?? null };
}

/** Own conversations (most recently active first) with search, cursor "load more" and local mutations. */
export function useConversations() {
  const [items, setItems] = useState<ConversationListEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const moreController = useRef<AbortController | null>(null);
  const silentController = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve()
      .then(() => {
        setLoading(true);
        setError(null);
        return listConversations(
          { limit: PAGE_SIZE, ...(debouncedQuery ? { q: debouncedQuery } : {}) },
          { signal: controller.signal },
        );
      })
      .then((page) => {
        setItems(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || isAbortError(reason)) return;
        setError(getErrorMessage(reason, { fallback: 'No se pudieron cargar las conversaciones' }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      moreController.current?.abort();
    };
  }, [nonce, debouncedQuery]);

  const loadMore = useCallback(() => {
    if (!nextCursor || loadingMore) return;
    const controller = new AbortController();
    moreController.current = controller;
    setLoadingMore(true);
    listConversations(
      { limit: PAGE_SIZE, cursor: nextCursor, ...(debouncedQuery ? { q: debouncedQuery } : {}) },
      { signal: controller.signal },
    )
      .then((page) => {
        setItems((current) => {
          const known = new Set(current.map((item) => item.id));
          return [...current, ...page.items.filter((item) => !known.has(item.id))];
        });
        setNextCursor(page.nextCursor);
      })
      .catch((reason: unknown) => {
        if (!isAbortError(reason)) setError(getErrorMessage(reason));
      })
      .finally(() => setLoadingMore(false));
  }, [nextCursor, loadingMore, debouncedQuery]);

  /** Inserts or replaces a conversation and moves it to the top (most recent activity). */
  const upsert = useCallback((conversation: Conversation) => {
    setItems((current) => {
      const previous = current.find((item) => item.id === conversation.id);
      return [toListEntry(conversation, previous), ...current.filter((item) => item.id !== conversation.id)];
    });
  }, []);

  const create = useCallback(
    async (body: CreateConversationRequest) => {
      const conversation = await createConversation(body);
      upsert(conversation);
      return conversation;
    },
    [upsert],
  );

  const update = useCallback(async (id: string, body: UpdateConversationRequest) => {
    const conversation = await updateConversation(id, body);
    setItems((current) => current.map((item) => (item.id === id ? toListEntry(conversation, item) : item)));
    return conversation;
  }, []);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  const silentRefresh = useCallback(() => {
    if (debouncedQuery !== '' || document.visibilityState !== 'visible') return;
    silentController.current?.abort();
    const controller = new AbortController();
    silentController.current = controller;
    listConversations({ limit: PAGE_SIZE }, { signal: controller.signal })
      .then((page) => {
        if (controller.signal.aborted) return;
        setItems((current) => mergeFirstPage(current, page.items));
      })
      .catch(() => {
        // Silent background poll: ignore transient failures to avoid UI flicker.
      });
  }, [debouncedQuery]);

  useEffect(() => {
    if (debouncedQuery !== '' || loading) return;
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
  }, [debouncedQuery, loading, silentRefresh]);

  return {
    items,
    searchQuery,
    setSearchQuery,
    loading,
    loadingMore,
    error,
    hasMore: nextCursor !== null,
    loadMore,
    create,
    update,
    upsert,
    reload,
    silentRefresh,
  };
}
