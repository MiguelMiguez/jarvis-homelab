import { Bot, FileText, MessagesSquare, User, Wrench, type LucideIcon } from 'lucide-react';
import { Banner } from '../../../components/Banner';
import { EmptyState } from '../../../components/EmptyState';
import { ErrorState } from '../../../components/ErrorState';
import { ExecutionInspector } from '../../../components/ExecutionInspector';
import { Loader } from '../../../components/Loader';
import { MessageBubble, type MessageBubbleStatus } from '../../../components/MessageBubble';
import { MessageList } from '../../../components/MessageList';
import { storedMessageState } from '../../../hooks/chat/chatThreadView';
import type { ChatMessage, MessageRole, MessageSpeechControls, PendingReply } from '../../../interfaces';
import { formatNumber, formatTime } from '../../../utils/format';
import { speakMessageActions } from './voiceActions';

const ROLE_META: Record<MessageRole, { author: string; icon: LucideIcon }> = {
  user: { author: 'Vos', icon: User },
  assistant: { author: 'JARVIS', icon: Bot },
  tool: { author: 'Herramienta', icon: Wrench },
  system: { author: 'Sistema', icon: Bot },
};

const PENDING_STATUS: Record<PendingReply['status'], MessageBubbleStatus> = {
  connecting: 'pending',
  streaming: 'streaming',
  error: 'error',
  cancelled: 'cancelled',
};

function messageMeta(message: ChatMessage): string | undefined {
  if (message.role !== 'assistant') return undefined;
  const parts = [message.provider, message.model].filter(Boolean);
  if (message.promptTokens !== null || message.completionTokens !== null) {
    parts.push(`${formatNumber(message.promptTokens ?? 0)} + ${formatNumber(message.completionTokens ?? 0)} tokens`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

function pendingStatusText(pending: PendingReply): string | undefined {
  if (pending.cancelling && (pending.status === 'connecting' || pending.status === 'streaming')) {
    return 'Deteniendo la respuesta…';
  }
  switch (pending.status) {
    case 'connecting':
      return pending.resumed ? 'Reanudando respuesta…' : 'Pensando…';
    case 'streaming': {
      const activity = pending.toolActivity;
      if (!activity || activity.length === 0) return undefined;
      const latest = activity[activity.length - 1]!;
      if (latest.status === 'running') return `Ejecutando herramienta: ${latest.toolId}…`;
      if (latest.status === 'pending_approval') {
        return `Herramienta ${latest.toolId} pendiente de aprobación humana (ver Aprobaciones).`;
      }
      if (latest.status === 'failed') return `Error en herramienta ${latest.toolId}: ${latest.message ?? 'falló'}`;
      return `Herramientas usadas: ${activity.map((a) => a.toolId).join(', ')}`;
    }
    case 'error':
      return pending.error ?? 'Error al generar la respuesta.';
    case 'cancelled':
      return pending.content ? 'Respuesta cancelada. Se guardó la parte generada.' : 'Respuesta cancelada.';
    default:
      return undefined;
  }
}

interface ChatThreadProps {
  messages: ChatMessage[];
  pending: PendingReply | null;
  optimisticUser: string | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  isNew: boolean;
  /** Optional persisted rolling summary rendered above the messages via Banner. */
  summary?: string | null;
  /** Read-aloud (TTS) for stored assistant messages; omitted → no speak action. */
  speech?: MessageSpeechControls;
}

/** Thread rendering: stored messages + optimistic user message + streaming reply. */
export const ChatThread = ({
  messages,
  pending,
  optimisticUser,
  loading,
  error,
  onRetry,
  isNew,
  summary,
  speech,
}: ChatThreadProps) => {
  if (loading) return <Loader label="Cargando conversación…" />;
  if (error) return <ErrorState message={error} onRetry={onRetry} />;

  const refused = pending?.refused === true && optimisticUser !== null;
  const showPending = pending !== null && !refused;
  const inFlight = pending?.status === 'streaming' || pending?.status === 'connecting';
  const scrollKey = `${messages.length}:${pending?.content.length ?? 0}:${pending?.status ?? ''}`;

  return (
    <MessageList
      ariaLabel="Mensajes de la conversación"
      scrollKey={scrollKey}
      busy={inFlight}
      emptyState={
        <EmptyState
          icon={MessagesSquare}
          title={isNew ? 'Nueva conversación' : 'Sin mensajes todavía'}
          description="Escribí tu consulta abajo. Las respuestas se generan con el proveedor elegido (local por defecto)."
        />
      }
    >
      {summary && (
        <Banner variant="info" icon={FileText} title="Resumen previo de la conversación">
          {summary}
        </Banner>
      )}
      {messages.map((message) => {
        const meta = ROLE_META[message.role];
        const state = storedMessageState(message);
        const speakable = message.role === 'assistant' && state.status === 'complete';
        return (
          <MessageBubble
            key={message.id}
            sender={message.role}
            author={meta.author}
            avatarIcon={meta.icon}
            content={message.content}
            format={message.role === 'assistant' ? 'markdown' : 'plain'}
            timestamp={formatTime(message.createdAt)}
            dateTime={message.createdAt}
            meta={messageMeta(message)}
            beforeContent={
              message.role === 'assistant' && message.trace ? (
                <ExecutionInspector trace={message.trace} />
              ) : undefined
            }
            status={state.status}
            statusText={state.statusText}
            actions={speakable ? speakMessageActions(speech, message.id, message.content) : undefined}
          />
        );
      })}
      {optimisticUser !== null && (
        <MessageBubble
          sender="user"
          author={ROLE_META.user.author}
          avatarIcon={ROLE_META.user.icon}
          content={optimisticUser}
          status={refused ? 'error' : 'complete'}
          statusText={refused ? `No se envió: ${pending?.error ?? ''}` : undefined}
          meta={inFlight ? 'Enviando…' : undefined}
        />
      )}
      {showPending && (
        <MessageBubble
          sender="assistant"
          author={ROLE_META.assistant.author}
          avatarIcon={ROLE_META.assistant.icon}
          content={pending.content}
          format="markdown"
          status={PENDING_STATUS[pending.status]}
          statusText={pendingStatusText(pending)}
          beforeContent={
            pending.liveTrace || pending.liveStatus || inFlight ? (
              <ExecutionInspector
                trace={pending.liveTrace}
                liveStatus={pending.liveStatus ?? (inFlight ? { phase: 'thinking', label: pendingStatusText(pending) ?? 'Pensando…' } : undefined)}
                inFlight={inFlight}
              />
            ) : undefined
          }
          meta={[pending.agentName, pending.provider, pending.model, pending.locality === 'cloud' ? 'nube' : pending.locality ? 'local' : undefined]
            .filter(Boolean)
            .join(' · ') || undefined}
        />
      )}
    </MessageList>
  );
};
