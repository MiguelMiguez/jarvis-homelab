import { Lock, MessageSquarePlus, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ConversationList, type ConversationListItem } from '../../components/ConversationList';
import { PageHeader, type PageHeaderAction } from '../../components/PageHeader';
import { SplitView } from '../../components/SplitView';
import { useChatController } from '../../hooks/chat/useChatController';
import { useMessageSpeech } from '../../hooks/chat/useMessageSpeech';
import { useVoiceDictation } from '../../hooks/chat/useVoiceDictation';
import { useVoiceIO } from '../../hooks/useVoiceIO';
import { CONVERSATION_TITLE_MAX_LENGTH } from '../../interfaces';
import { formatRelative } from '../../utils/format';
import { chatHeaderBadges } from './parts/chatHeader';
import { ChatComposer } from './parts/ChatComposer';
import { ChatThread } from './parts/ChatThread';

/** /chat (new conversation) and /chat/:id. */
export const ChatPage = () => {
  const { id } = useParams<{ id: string }>();
  const chat = useChatController(id);
  const voice = useVoiceIO();
  const dictation = useVoiceDictation(voice, chat.draft, chat.setDraft);
  const speech = useMessageSpeech(voice, id);
  const [confirmSensitive, setConfirmSensitive] = useState(false);
  const { conversations, thread, models, current } = chat;

  const listItems: ConversationListItem[] = conversations.items.map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: formatRelative(item.updatedAt),
    badge: item.sensitivity === 'sensitive' ? { icon: Lock, label: 'Sensible' } : undefined,
    status: chat.activityOf(item),
  }));

  // Busy only for this conversation's own reply: the others (and "new") stay usable.
  const busy = thread.isStreaming || chat.creating;
  const pending = thread.pending;

  const headerActions: PageHeaderAction[] =
    id && current?.sensitivity === 'standard'
      ? [
          {
            id: 'mark-sensitive',
            label: 'Marcar como sensible',
            icon: ShieldAlert,
            collapsible: true,
            disabled: busy,
            onClick: () => setConfirmSensitive(true),
          },
        ]
      : [];

  return (
    <>
      <SplitView
        ariaLabel="Chat con JARVIS"
        mode={id ? 'detail' : 'master'}
        sidebar={
          <ConversationList
            ariaLabel="Conversaciones"
            items={listItems}
            activeId={id}
            onSelect={chat.select}
            onRename={chat.rename}
            maxTitleLength={CONVERSATION_TITLE_MAX_LENGTH}
            loading={conversations.loading}
            error={conversations.error}
            onRetry={conversations.reload}
            emptyLabel="Todavía no hay conversaciones"
            hasMore={conversations.hasMore}
            loadingMore={conversations.loadingMore}
            onLoadMore={conversations.loadMore}
            primaryAction={{ label: 'Nueva conversación', icon: MessageSquarePlus, onClick: chat.startNew, disabled: chat.creating }}
          />
        }
        header={
          <PageHeader
            size="compact"
            title={id ? current?.title || 'Conversación' : 'Nueva conversación'}
            // Master/detail on small screens; desktop keeps the list visible.
            back={id ? { label: 'Volver a conversaciones', onClick: chat.startNew, compactOnly: true } : undefined}
            badges={chatHeaderBadges(chat.sensitivity, pending)}
            actionItems={headerActions}
          />
        }
        content={
          <ChatThread
            messages={thread.messages}
            pending={pending}
            optimisticUser={thread.optimisticUser}
            loading={thread.loading}
            error={thread.error}
            onRetry={thread.reload}
            isNew={!id}
            speech={speech}
          />
        }
        footer={
          <ChatComposer
            draft={chat.draft}
            onDraftChange={chat.setDraft}
            onSubmit={() => void chat.submit()}
            onCancel={thread.cancel}
            busy={busy}
            cancelling={thread.cancelling}
            disabled={Boolean(thread.error) || thread.loading}
            provider={models.provider}
            onProviderChange={models.setProvider}
            providerOptions={models.providerOptions}
            model={models.model}
            onModelChange={models.setModel}
            modelOptions={models.modelOptions}
            modelsLoading={models.modelsLoading}
            newSensitivity={id ? undefined : chat.newSensitivity}
            onNewSensitivityChange={id ? undefined : chat.setNewSensitivity}
            voice={voice}
            onVoiceToggle={dictation.toggle}
          />
        }
      />

      <ConfirmDialog
        open={confirmSensitive}
        title="Marcar conversación como sensible"
        message="Una conversación sensible nunca se envía a proveedores en la nube. Este cambio no se puede deshacer."
        confirmLabel="Marcar como sensible"
        loading={chat.updating}
        onConfirm={() => void chat.markSensitive().then(() => setConfirmSensitive(false))}
        onCancel={() => setConfirmSensitive(false)}
      />
    </>
  );
};
