import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { chatConversationPath, ROUTES } from '../../config/routes';
import type { Conversation, ConversationSensitivity } from '../../interfaces';
import { getErrorMessage } from '../../utils/errors';
import { useNotification } from '../useNotification';
import { useChatModels } from './useChatModels';
import { useChatThread } from './useChatThread';
import { useConversations } from './useConversations';

/**
 * Chat screen orchestration: list + thread + model selection + composer draft. Sending from
 * /chat (no conversation yet) creates one with the chosen sensitivity, then streams into it.
 */
export function useChatController(routeId: string | undefined) {
  const navigate = useNavigate();
  const notification = useNotification();
  const conversations = useConversations();
  const thread = useChatThread(routeId);
  const [newSensitivity, setNewSensitivity] = useState<ConversationSensitivity>('standard');
  const [draft, setDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [updating, setUpdating] = useState(false);

  const listed = routeId ? conversations.items.find((item) => item.id === routeId) : undefined;
  const current: Conversation | null = listed ?? thread.conversation;
  const sensitivity = current?.sensitivity ?? newSensitivity;
  const models = useChatModels(sensitivity);

  const { create, update, reload: reloadList } = conversations;
  const { send, setConversation, isStreaming } = thread;
  const { provider, model } = models;

  const submit = useCallback(async () => {
    const content = draft.trim();
    if (!content || isStreaming || creating) return;

    let targetId = routeId;
    let created: Conversation | null = null;
    if (!targetId) {
      setCreating(true);
      try {
        created = await create({ sensitivity: newSensitivity });
        setConversation(created);
        targetId = created.id;
      } catch (reason) {
        notification.error(getErrorMessage(reason, { fallback: 'No se pudo crear la conversación.' }));
        return;
      } finally {
        setCreating(false);
      }
    }

    setDraft('');
    // send() marks the conversation as streaming synchronously, so navigating to it right after
    // does not reload the (still empty) thread.
    const sending = send(targetId, content, { provider, model });
    if (created) navigate(chatConversationPath(created.id));
    const accepted = await sending;
    if (!accepted) setDraft((currentDraft) => currentDraft || content);
    reloadList(); // titles are derived server-side from the first message; order changes
  }, [draft, isStreaming, creating, routeId, create, newSensitivity, setConversation, send, provider, model, navigate, notification, reloadList]);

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

  const select = useCallback((id: string) => navigate(chatConversationPath(id)), [navigate]);
  const startNew = useCallback(() => navigate(ROUTES.chat), [navigate]);

  return {
    conversations,
    thread,
    models,
    current,
    sensitivity,
    newSensitivity,
    setNewSensitivity,
    draft,
    setDraft,
    submit,
    creating,
    updating,
    rename,
    markSensitive,
    select,
    startNew,
  };
}
