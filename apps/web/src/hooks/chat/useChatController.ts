import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { chatConversationPath, ROUTES } from '../../config/routes';
import {
  NEW_CONVERSATION_DRAFT_KEY,
  type Conversation,
  type ConversationActivity,
  type ConversationListEntry,
  type ConversationSensitivity,
} from '../../interfaces';
import { getErrorMessage } from '../../utils/errors';
import { summarizeConversation } from '../../services/chat.service';
import { useChatGeneration } from '../useChatGeneration';
import { useNotification } from '../useNotification';
import { conversationActivity } from './conversationActivity';
import { useChatAgents } from './useChatAgents';
import { useChatModels } from './useChatModels';
import { useChatThread } from './useChatThread';
import { useConversations } from './useConversations';

/**
 * Chat screen orchestration: list + thread + model selection + composer draft. Sending from
 * /chat (no conversation yet) creates one with the chosen sensitivity, then streams into it.
 * Replies and drafts live in the app-level ChatGenerationProvider, so they survive switching
 * conversation or page; each conversation is busy only while its own reply is generating.
 */
export function useChatController(routeId: string | undefined) {
  const navigate = useNavigate();
  const notification = useNotification();
  const generationStore = useChatGeneration();
  const conversations = useConversations();
  const thread = useChatThread(routeId);
  const [newSensitivity, setNewSensitivity] = useState<ConversationSensitivity>('standard');
  const [creating, setCreating] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [think, setThink] = useState(false);

  const listed = routeId ? conversations.items.find((item) => item.id === routeId) : undefined;
  const current: Conversation | null = listed ?? thread.conversation;
  const sensitivity = current?.sensitivity ?? newSensitivity;
  const models = useChatModels(sensitivity);
  const agents = useChatAgents();

  const { create, update, upsert, reload: reloadList, items } = conversations;
  const { send, setConversation, adopt, isStreaming, silentRefresh: silentRefreshThread } = thread;
  const { provider, model } = models;
  const { agentId } = agents;
  const { state: generationState, setDraft: setStoredDraft, resume } = generationStore;

  const draftKey = routeId ?? NEW_CONVERSATION_DRAFT_KEY;
  const draft = generationState.drafts[draftKey] ?? '';
  const setDraft = useCallback((value: string) => setStoredDraft(draftKey, value), [draftKey, setStoredDraft]);

  // A reply ended somewhere: titles, order and per-conversation state changed server-side.
  const settledCount = generationState.settledCount;
  const lastSettled = useRef(settledCount);
  useEffect(() => {
    if (lastSettled.current === settledCount) return;
    lastSettled.current = settledCount;
    reloadList();
  }, [settledCount, reloadList]);

  // Listed replies generating server-side (reload, another tab) are watched so their state in the
  // list stays live (at most 3 per user). Runs per list snapshot: a stale snapshot cannot loop.
  const generations = generationState.generations;
  const generationsRef = useRef(generations);
  useEffect(() => {
    generationsRef.current = generations;
  }, [generations]);
  useEffect(() => {
    for (const item of items) {
      if (item.activeGeneration && !generationsRef.current[item.id]) resume(item.id);
    }
  }, [items, resume]);

  // If the sidebar poll sees the open conversation updated elsewhere (voice turn, approval run),
  // refresh the open thread immediately instead of waiting for the next thread poll tick.
  const listedUpdatedAt = listed?.updatedAt ?? null;
  const lastListedRef = useRef<{ id: string | undefined; updatedAt: string | null }>({
    id: routeId,
    updatedAt: listedUpdatedAt,
  });
  useEffect(() => {
    const prev = lastListedRef.current;
    lastListedRef.current = { id: routeId, updatedAt: listedUpdatedAt };
    if (prev.id !== routeId) return;
    if (!listedUpdatedAt || prev.updatedAt === null || prev.updatedAt === listedUpdatedAt) return;
    if (!isStreaming) silentRefreshThread();
  }, [routeId, listedUpdatedAt, isStreaming, silentRefreshThread]);

  const unread = generationState.unread;
  const activityOf = useCallback(
    (entry: ConversationListEntry): ConversationActivity | undefined =>
      conversationActivity(entry, generations[entry.id], Boolean(unread[entry.id])),
    [generations, unread],
  );

  const submitText = useCallback(
    async (rawText: string) => {
      const content = rawText.trim();
      if (!content || isStreaming || creating) return;

      let targetId = routeId;
      let created: Conversation | null = null;
      if (!targetId) {
        setCreating(true);
        try {
          created = await create({ sensitivity: newSensitivity });
          adopt(created);
          targetId = created.id;
        } catch (reason) {
          notification.error(getErrorMessage(reason, { fallback: 'No se pudo crear la conversación.' }));
          return;
        } finally {
          setCreating(false);
        }
      }

      setDraft('');
      // send() registers the reply in the store synchronously, before navigating to the new thread.
      const sending = send(targetId, content, { provider, model, agentId, ...(think && { think: true }) });
      if (created) navigate(chatConversationPath(created.id));
      // A refusal restores the text into that conversation's draft (store reducer).
      await sending;
    },
    [isStreaming, creating, routeId, create, newSensitivity, adopt, setDraft, send, provider, model, agentId, think, navigate, notification],
  );

  const submit = useCallback(() => submitText(draft), [submitText, draft]);

  const rename = useCallback(
    async (id: string, title: string) => {
      try {
        const updated = await update(id, { title });
        if (id === routeId) setConversation(updated);
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo renombrar.' }));
      }
    },
    [update, routeId, setConversation, notification],
  );

  /** One-way: standard -> sensitive. */
  const markSensitive = useCallback(async () => {
    if (!routeId) return false;
    setUpdating(true);
    try {
      const updated = await update(routeId, { sensitivity: 'sensitive' });
      setConversation(updated);
      notification.success('La conversación ahora es sensible: solo usará proveedores locales.');
      return true;
    } catch (reason) {
      notification.error(getErrorMessage(reason, { fallback: 'No se pudo cambiar la sensibilidad.' }));
      return false;
    } finally {
      setUpdating(false);
    }
  }, [routeId, update, setConversation, notification]);

  const summarize = useCallback(async () => {
    if (!routeId || summarizing) return;
    setSummarizing(true);
    try {
      const updated = await summarizeConversation(routeId);
      upsert(updated);
      setConversation(updated);
      notification.success('Resumen guardado para preservar el contexto de este chat.', { title: 'Conversación resumida' });
    } catch (reason) {
      notification.error(getErrorMessage(reason, { fallback: 'No se pudo resumir la conversación.' }));
    } finally {
      setSummarizing(false);
    }
  }, [routeId, summarizing, upsert, setConversation, notification]);

  const select = useCallback((id: string) => navigate(chatConversationPath(id)), [navigate]);
  const startNew = useCallback(() => navigate(ROUTES.chat), [navigate]);

  return {
    conversations,
    thread,
    models,
    agents,
    think,
    setThink,
    current,
    sensitivity,
    newSensitivity,
    setNewSensitivity,
    draft,
    setDraft,
    submit,
    submitText,
    creating,
    updating,
    summarizing,
    summarize,
    rename,
    markSensitive,
    select,
    startNew,
    activityOf,
  };
}
