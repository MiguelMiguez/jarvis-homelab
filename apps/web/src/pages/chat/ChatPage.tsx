import { ArrowLeft, Lock, MessageSquarePlus, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ConversationList, type ConversationListItem } from '../../components/ConversationList';
import { IconButton } from '../../components/IconButton';
import { StatusBadge } from '../../components/StatusBadge';
import { useChatController } from '../../hooks/chat/useChatController';
import { useVoiceIO } from '../../hooks/useVoiceIO';
import { CONVERSATION_TITLE_MAX_LENGTH } from '../../interfaces';
import { cx } from '../../utils/classNames';
import { formatRelative } from '../../utils/format';
import { SENSITIVITY_BADGE } from '../../utils/labels';
import { ChatComposer } from './parts/ChatComposer';
import { ChatThread } from './parts/ChatThread';
import './ChatPage.css';

/** /chat (new conversation) and /chat/:id. */
export const ChatPage = () => {
  const { id } = useParams<{ id: string }>();
  const chat = useChatController(id);
  const voice = useVoiceIO();
  const [confirmSensitive, setConfirmSensitive] = useState(false);
  const { conversations, thread, models, current } = chat;

  const listItems: ConversationListItem[] = conversations.items.map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: formatRelative(item.updatedAt),
    badge:
      item.sensitivity === 'sensitive' ? (
        <>
          <Lock aria-hidden="true" />
          <span className="sr-only">Sensible</span>
        </>
      ) : undefined,
  }));

  const sensitivityBadge = SENSITIVITY_BADGE[chat.sensitivity];
  const busy = thread.isStreaming || chat.creating;
  const pending = thread.pending;

  return (
    <section className={cx('chat-page', id ? 'chat-page--detail' : 'chat-page--list')} aria-label="Chat con JARVIS">
      <aside className="chat-page__sidebar">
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
          header={
            <Button icon={MessageSquarePlus} fullWidth onClick={chat.startNew} disabled={busy}>
              Nueva conversación
            </Button>
          }
        />
      </aside>

      <div className="chat-page__main">
        <header className="chat-page__header">
          {id && (
            // Master/detail on small screens (shown via token); desktop keeps the list visible.
            <IconButton icon={ArrowLeft} label="Volver a conversaciones" className="chat-page__back" onClick={chat.startNew} />
          )}
          <div className="chat-page__heading">
            <h1 className="chat-page__title">{id ? current?.title || 'Conversación' : 'Nueva conversación'}</h1>
            <div className="chat-page__badges">
              <StatusBadge size="sm" icon={chat.sensitivity === 'sensitive' ? Lock : undefined} label={sensitivityBadge.label} variant={sensitivityBadge.variant} />
              {pending?.status === 'connecting' && <StatusBadge size="sm" dot label="Procesando…" variant="info" />}
              {pending?.status === 'streaming' && (
                <StatusBadge size="sm" dot label={`Generando · ${pending.model ?? ''}`.trim()} variant="accent" />
              )}
            </div>
          </div>
          {id && current?.sensitivity === 'standard' && (
            <>
              <Button
                variant="outline"
                size="sm"
                icon={ShieldAlert}
                className="chat-page__action-full"
                onClick={() => setConfirmSensitive(true)}
                disabled={busy}
              >
                Marcar como sensible
              </Button>
              <IconButton
                icon={ShieldAlert}
                label="Marcar como sensible"
                variant="subtle"
                className="chat-page__action-compact"
                onClick={() => setConfirmSensitive(true)}
                disabled={busy}
              />
            </>
          )}
        </header>

        <div className="chat-page__thread">
          <ChatThread
            messages={thread.messages}
            pending={pending}
            optimisticUser={thread.optimisticUser}
            loading={thread.loading}
            error={thread.error}
            onRetry={thread.reload}
            isNew={!id}
          />
        </div>

        <div className="chat-page__composer">
          <ChatComposer
            draft={chat.draft}
            onDraftChange={chat.setDraft}
            onSubmit={() => void chat.submit()}
            onCancel={thread.cancel}
            busy={busy}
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
          />
        </div>
      </div>

      <ConfirmDialog
        open={confirmSensitive}
        title="Marcar conversación como sensible"
        message="Una conversación sensible nunca se envía a proveedores en la nube. Este cambio no se puede deshacer."
        confirmLabel="Marcar como sensible"
        loading={chat.updating}
        onConfirm={() => void chat.markSensitive().then(() => setConfirmSensitive(false))}
        onCancel={() => setConfirmSensitive(false)}
      />
    </section>
  );
};
