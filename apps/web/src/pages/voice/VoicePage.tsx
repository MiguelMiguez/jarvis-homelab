import { Bot, MessageSquareText, Mic, MicOff, RotateCcw, Square, User, Volume2, VolumeX, X } from 'lucide-react';
import { useState } from 'react';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { IconButton } from '../../components/IconButton';
import { MessageBubble } from '../../components/MessageBubble';
import { MessageList } from '../../components/MessageList';
import { Modal } from '../../components/Modal';
import { Select } from '../../components/Select';
import { StatusBadge } from '../../components/StatusBadge';
import { useVoiceConversation } from '../../hooks/voice/useVoiceConversation';
import { formatTime } from '../../utils/format';
import { markdownToPlainText } from '../../utils/markdown';
import { AGENT_ANIMATIONS, deriveAgentAnimationState, formatElapsedTime } from './agentAnimations';
import { AgentStage } from './parts/AgentStage';
import './VoicePage.css';

const CAPTION_MAX_CHARS = 240;

function truncateCaption(text: string): string {
  const plain = markdownToPlainText(text).replace(/\s+/g, ' ').trim();
  if (plain.length <= CAPTION_MAX_CHARS) return plain;
  return `${plain.slice(0, CAPTION_MAX_CHARS - 1).trimEnd()}…`;
}

/** `/voice` — Dedicated full-stage voice conversation with animated background agent. */
export const VoicePage = () => {
  const session = useVoiceConversation();
  const { voice, thread, agents } = session;
  const [transcriptOpen, setTranscriptOpen] = useState(false);

  const derived = deriveAgentAnimationState({
    voiceStatus: voice.status,
    isStreaming: thread.isStreaming,
    pending: thread.pending,
    error: session.localError,
  });
  const config = AGENT_ANIMATIONS[derived.state];

  const isRecording = voice.status === 'recording';
  const isTranscribing = voice.status === 'transcribing';
  const isSpeaking = voice.status === 'speaking';
  const canStopResponse = thread.isStreaming || isSpeaking;
  const hasConversation = thread.messages.length > 0 || Boolean(thread.pending);

  const micLabel = isRecording
    ? `Mutear y enviar · ${formatElapsedTime(session.recordingSeconds)}`
    : isTranscribing
      ? 'Transcribiendo…'
      : 'Hablar';

  const statusLabel = derived.detail ? `${config.label} · ${derived.detail}` : config.label;
  const captionText = isRecording
    ? session.lastTranscript
      ? `Último mensaje: “${truncateCaption(session.lastTranscript)}”`
      : config.hint
    : session.liveCaption
      ? truncateCaption(session.liveCaption)
      : session.lastTranscript
        ? `“${truncateCaption(session.lastTranscript)}”`
        : config.hint;

  return (
    <div className="voice-page">
      <section className="voice-page__stage-card" aria-label="Charla por voz con JARVIS">
        <AgentStage state={derived.state} config={config} />

        {/* Top floating glass bar */}
        <header className="voice-page__topbar">
          <div className="voice-page__status">
            <StatusBadge label={statusLabel} variant={config.badgeVariant} dot />
          </div>
          <div className="voice-page__toolbar">
            {agents.agentOptions.length > 1 && (
              <div className="voice-page__agent-select">
                <Select
                  size="sm"
                  aria-label="Agente"
                  value={agents.agentId}
                  options={agents.agentOptions}
                  onChange={(event) => agents.setAgentId(event.target.value)}
                />
              </div>
            )}
            <IconButton
              icon={session.autoSpeak ? Volume2 : VolumeX}
              label={session.autoSpeak ? 'Silenciar respuestas automáticas' : 'Activar respuestas en voz alta'}
              variant="subtle"
              size="sm"
              pressed={session.autoSpeak}
              disabled={!voice.ttsSupported}
              onClick={session.toggleAutoSpeak}
            />
            <IconButton
              icon={MessageSquareText}
              label="Ver transcripción de la charla"
              variant="subtle"
              size="sm"
              onClick={() => setTranscriptOpen(true)}
            />
            <IconButton
              icon={RotateCcw}
              label="Iniciar nueva charla"
              variant="subtle"
              size="sm"
              disabled={!hasConversation && !session.conversationId}
              onClick={session.resetSession}
            />
          </div>
        </header>

        {/* Subtle center state heading */}
        <div className="voice-page__center-meta">
          <h1 className="voice-page__title">JARVIS</h1>
          <p className="voice-page__hint">{config.hint}</p>
        </div>

        {/* Bottom floating caption + microphone dock */}
        <div className="voice-page__bottom">
          {!voice.sttSupported && voice.sttUnavailableReason && (
            <div className="voice-page__notice">
              <Banner variant="warning" title="Micrófono no disponible">
                {voice.sttUnavailableReason}
              </Banner>
            </div>
          )}

          {captionText && (
            <button
              type="button"
              className="voice-page__caption"
              onClick={() => setTranscriptOpen(true)}
              aria-label="Abrir transcripción completa"
            >
              {captionText}
            </button>
          )}

          <div className="voice-page__dock">
            {isRecording && (
              <IconButton
                icon={X}
                label="Cancelar grabación"
                variant="subtle"
                size="lg"
                onClick={session.cancelMicrophone}
              />
            )}

            <Button
              variant={isRecording ? 'danger' : 'primary'}
              size="lg"
              icon={isRecording ? MicOff : Mic}
              loading={isTranscribing}
              disabled={!voice.sttSupported || isTranscribing}
              aria-pressed={isRecording}
              onClick={session.toggleMicrophone}
              className="voice-page__mic-btn"
            >
              {micLabel}
            </Button>

            {canStopResponse && (
              <IconButton
                icon={Square}
                label={isSpeaking ? 'Silenciar respuesta' : 'Detener respuesta'}
                variant="subtle"
                size="lg"
                onClick={session.stopResponse}
              />
            )}
          </div>
        </div>
      </section>

      <Modal
        open={transcriptOpen}
        onClose={() => setTranscriptOpen(false)}
        title="Transcripción"
        description="Historial de la charla actual con JARVIS."
        size="lg"
      >
        <div className="voice-page__transcript">
          <MessageList
            ariaLabel="Mensajes de la charla"
            scrollKey={`${thread.messages.length}-${thread.pending?.content.length ?? 0}`}
            busy={thread.isStreaming}
            emptyState={
              <EmptyState
                size="sm"
                title="Sin mensajes todavía"
                description="Habilitá el micrófono para empezar la charla."
              />
            }
          >
            {thread.messages.map((message) => (
              <MessageBubble
                key={message.id}
                sender={message.role}
                author={message.role === 'user' ? 'Vos' : message.role === 'assistant' ? 'JARVIS' : message.role}
                content={message.content}
                format={message.role === 'assistant' ? 'markdown' : 'plain'}
                timestamp={formatTime(message.createdAt)}
                dateTime={message.createdAt}
                avatarIcon={message.role === 'user' ? User : Bot}
                status={message.status === 'complete' ? 'complete' : message.status}
              />
            ))}
            {thread.pending && (
              <MessageBubble
                sender="assistant"
                author="JARVIS"
                content={thread.pending.content}
                format="markdown"
                avatarIcon={Bot}
                status={thread.pending.status === 'connecting' ? 'pending' : thread.pending.status}
                statusText={thread.pending.error}
              />
            )}
          </MessageList>
        </div>
      </Modal>
    </div>
  );
};
