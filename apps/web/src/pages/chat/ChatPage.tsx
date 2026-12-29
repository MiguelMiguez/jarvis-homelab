import { FileText, Lock, MessageSquarePlus, ShieldAlert, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { useParams } from 'react-router-dom';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ConversationList, type ConversationListItem } from '../../components/ConversationList';
import { PageHeader, type PageHeaderAction } from '../../components/PageHeader';
import { SplitView } from '../../components/SplitView';
import { useChatController } from '../../hooks/chat/useChatController';
import { useMessageSpeech } from '../../hooks/chat/useMessageSpeech';
import { useVoiceDictation } from '../../hooks/chat/useVoiceDictation';
import { useNotification } from '../../hooks/useNotification';
import { useVoiceIO } from '../../hooks/useVoiceIO';
import { CONVERSATION_TITLE_MAX_LENGTH } from '../../interfaces';
import { analyzeScreenImage } from '../../services/vision.service';
import { formatRelative } from '../../utils/format';
import { markdownToPlainText } from '../../utils/markdown';
import { captureScreenFrame, fileToImageAttachment, type ImageAttachment } from '../../utils/screenCapture';
import { chatHeaderBadges } from './parts/chatHeader';
import { ChatComposer } from './parts/ChatComposer';
import { ChatThread } from './parts/ChatThread';

/** /chat (new conversation) and /chat/:id. */
export const ChatPage = () => {
  const { id } = useParams<{ id: string }>();
  const chat = useChatController(id);
  const voice = useVoiceIO();
  const [voiceMode, setVoiceMode] = useState(false);
  const { notify } = useNotification();
  const { conversations, thread, models, current } = chat;
  // Busy only for this conversation's own reply: the others (and "new") stay usable.
  const busy = thread.isStreaming || chat.creating;
  const pending = thread.pending;
  const dictation = useVoiceDictation(
    voice,
    chat.draft,
    chat.setDraft,
    voiceMode
      ? (transcript) => {
          if (busy) {
            chat.setDraft(transcript);
            notify('info', 'JARVIS está respondiendo; dejé tu dictado en el cuadro de texto.');
            return;
          }
          void chat.submitText(transcript);
        }
      : undefined,
  );
  const speech = useMessageSpeech(voice, id);
  const [confirmSensitive, setConfirmSensitive] = useState(false);
  const [attachment, setAttachment] = useState<ImageAttachment | null>(null);
  const [analyzingImage, setAnalyzingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wasStreamingRef = useRef(false);
  const lastSpokenIdRef = useRef<string | null>(null);

  useEffect(() => {
    const justFinished = wasStreamingRef.current && !thread.isStreaming;
    wasStreamingRef.current = thread.isStreaming;
    if (!voiceMode || !voice.ttsSupported || !justFinished) return;
    const lastAssistant = [...thread.messages]
      .reverse()
      .find((m) => m.role === 'assistant' && m.status === 'complete' && m.content.trim().length > 0);
    if (!lastAssistant || lastSpokenIdRef.current === lastAssistant.id) return;
    lastSpokenIdRef.current = lastAssistant.id;
    speech.onToggle(lastAssistant.id, markdownToPlainText(lastAssistant.content));
  }, [voiceMode, voice.ttsSupported, thread.isStreaming, thread.messages, speech]);

  const listItems: ConversationListItem[] = conversations.items.map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: formatRelative(item.updatedAt),
    badge: item.sensitivity === 'sensitive' ? { icon: Lock, label: 'Sensible' } : undefined,
    status: chat.activityOf(item),
  }));

  const handleCaptureScreen = async () => {
    try {
      const captured = await captureScreenFrame();
      setAttachment(captured);
      if (!id && chat.newSensitivity !== 'sensitive') chat.setNewSensitivity('sensitive');
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') return;
      notify('error', err instanceof Error ? err.message : 'No se pudo capturar la pantalla.');
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const attached = await fileToImageAttachment(file);
      setAttachment(attached);
      if (!id && chat.newSensitivity !== 'sensitive') chat.setNewSensitivity('sensitive');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'No se pudo cargar la imagen.');
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (!file) continue;
        event.preventDefault();
        void fileToImageAttachment(file)
          .then((attached) => {
            setAttachment(attached);
            if (!id && chat.newSensitivity !== 'sensitive') chat.setNewSensitivity('sensitive');
          })
          .catch((err: unknown) => {
            notify('error', err instanceof Error ? err.message : 'No se pudo pegar la imagen.');
          });
        return;
      }
    }
  };

  const handleSubmitWithOptionalImage = async () => {
    if (!attachment) {
      await chat.submit();
      return;
    }
    const userQuestion = chat.draft.trim() || 'Describí en detalle lo que se ve en esta captura y ayudame si detectás algún problema.';
    setAnalyzingImage(true);
    try {
      const vision = await analyzeScreenImage({
        imageBase64: attachment.base64,
        mimeType: attachment.mimeType,
        prompt: userQuestion,
      });
      setAttachment(null);
      chat.setDraft('');
      const composed = `${userQuestion}\n\n[Análisis visual local (${vision.model}) de "${attachment.label}"]:\n${vision.description}`;
      await chat.submitText(composed);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Error analizando la captura localmente.');
    } finally {
      setAnalyzingImage(false);
    }
  };

  const headerActions: PageHeaderAction[] = [];
  if (voice.ttsSupported) {
    headerActions.push({
      id: 'voice-mode',
      label: voiceMode ? 'Modo voz: activo' : 'Modo voz',
      icon: voiceMode ? Volume2 : VolumeX,
      collapsible: true,
      onClick: () => setVoiceMode((prev) => !prev),
    });
  }
  if (id && thread.messages.length >= 2) {
    headerActions.push({
      id: 'summarize',
      label: chat.summarizing ? 'Resumiendo…' : 'Resumir',
      icon: FileText,
      collapsible: true,
      disabled: busy || chat.summarizing,
      onClick: () => void chat.summarize(),
    });
  }
  if (id && current?.sensitivity === 'standard') {
    headerActions.push({
      id: 'mark-sensitive',
      label: 'Marcar como sensible',
      icon: ShieldAlert,
      collapsible: true,
      disabled: busy,
      onClick: () => setConfirmSensitive(true),
    });
  }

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
            search={{
              value: conversations.searchQuery,
              onChange: conversations.setSearchQuery,
              placeholder: 'Buscar en chats…',
              ariaLabel: 'Buscar conversaciones',
            }}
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
            summary={current?.summary}
            speech={speech}
          />
        }
        footer={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(event) => void handleFileChange(event)}
            />
            <ChatComposer
              draft={chat.draft}
              onDraftChange={chat.setDraft}
              onSubmit={() => void handleSubmitWithOptionalImage()}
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
              agentId={chat.agents.agentId}
              onAgentChange={chat.agents.setAgentId}
              agentOptions={chat.agents.agentOptions}
              newSensitivity={id ? undefined : chat.newSensitivity}
              onNewSensitivityChange={id ? undefined : chat.setNewSensitivity}
              voice={voice}
              voiceDisabled={voiceMode && busy}
              onVoiceToggle={() => {
                if (voice.status === 'speaking') voice.stopSpeaking();
                dictation.toggle();
              }}
              attachment={
                attachment
                  ? { previewUrl: attachment.previewUrl, label: attachment.label, onRemove: () => setAttachment(null) }
                  : undefined
              }
              onCaptureScreen={() => void handleCaptureScreen()}
              onPickImage={() => fileInputRef.current?.click()}
              onPaste={handlePaste}
              analyzingImage={analyzingImage}
              think={chat.think}
              onThinkToggle={() => chat.setThink((prev) => !prev)}
            />
          </>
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
