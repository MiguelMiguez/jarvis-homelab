import { Bot, MessagesSquare, User, Wrench, type LucideIcon } from 'lucide-react';
import { EmptyState } from '../../../components/EmptyState';
import { ErrorState } from '../../../components/ErrorState';
import { Loader } from '../../../components/Loader';
import { MessageBubble, type MessageBubbleStatus } from '../../../components/MessageBubble';
import { MessageList } from '../../../components/MessageList';
import type { PendingReply } from '../../../hooks/chat/useChatThread';
import type { ChatMessage, MessageRole, MessageSpeechControls } from '../../../interfaces';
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
  switch (pending.status) {
    case 'connecting':
      return 'Pensando…';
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
      return `${pending.error ?? 'Error al generar la respuesta.'}${pending.content ? ' La respuesta parcial no se guardó.' : ''}`;
    case 'cancelled':
      return 'Respuesta cancelada. La parte generada no se guardó.';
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
  /** Read-aloud (TTS) for stored assistant messages; omitted → no speak action. */
  speech?: MessageSpeechControls;
}

/** Thread rendering: stored messages + optimistic user message + streaming reply. */
export const ChatThread = ({ messages, pending, optimisticUser, loading, error, onRetry, isNew, speech }: ChatThreadProps) => {
  if (loading) return <Loader label="Cargando conversación…" />;
  if (error) return <ErrorState message={error} onRetry={onRetry} />;

  const refused = pending?.status === 'error' && !pending.content && optimisticUser !== null;
  const showPending = pending !== null && !refused;
  const scrollKey = `${messages.length}:${pending?.content.length ?? 0}:${pending?.status ?? ''}`;

  return (
    <MessageList
      ariaLabel="Mensajes de la conversación"
      scrollKey={scrollKey}
      busy={pending?.status === 'streaming' || pending?.status === 'connecting'}
      emptyState={
        <EmptyState
          icon={MessagesSquare}
          title={isNew ? 'Nueva conversación' : 'Sin mensajes todavía'}
          description="Escribí tu consulta abajo. Las respuestas se generan con el proveedor elegido (local por defecto)."
        />
      }
    >
      {messages.map((message) => {
        const meta = ROLE_META[message.role];
        return (
          <MessageBubble
            key={message.id}
            sender={message.role}
            author={meta.author}
            avatarIcon={meta.icon}
            content={message.content}
            timestamp={formatTime(message.createdAt)}
            dateTime={message.createdAt}
            meta={messageMeta(message)}
            actions={message.role === 'assistant' ? speakMessageActions(speech, message.id, message.content) : undefined}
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
          meta={refused ? undefined : 'Enviando…'}
        />
      )}
      {showPending && (
        <MessageBubble
          sender="assistant"
          author={ROLE_META.assistant.author}
          avatarIcon={ROLE_META.assistant.icon}
          content={pending.content}
          status={PENDING_STATUS[pending.status]}
          statusText={pendingStatusText(pending)}
          meta={[pending.provider, pending.model, pending.locality === 'cloud' ? 'nube' : pending.locality ? 'local' : undefined]
            .filter(Boolean)
            .join(' · ') || undefined}
        />
      )}
    </MessageList>
  );
};
