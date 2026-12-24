import type {
  ConversationActivity,
  ConversationActivityKind,
  ConversationGeneration,
  ConversationListEntry,
} from '../../interfaces';

/** Accessible labels of the per-conversation state in the list. */
export const CONVERSATION_ACTIVITY_LABELS: Readonly<Record<ConversationActivityKind, string>> = {
  generating: 'Generando respuesta',
  awaiting_approval: 'Esperando aprobación',
  unread: 'Respuesta nueva',
  error: 'Error en la respuesta',
  cancelled: 'Cancelada',
};

const activity = (kind: ConversationActivityKind): ConversationActivity => ({
  kind,
  label: CONVERSATION_ACTIVITY_LABELS[kind],
});

/**
 * State shown next to a conversation in the list. The live store wins (it is fresher than the
 * list DTO); without a live entry it falls back to `activeGeneration` / `lastAssistantStatus`.
 */
export function conversationActivity(
  entry: Pick<ConversationListEntry, 'activeGeneration' | 'lastAssistantStatus'>,
  generation: ConversationGeneration | undefined,
  unread: boolean,
): ConversationActivity | undefined {
  if (generation && !generation.refused) {
    switch (generation.phase) {
      case 'connecting':
      case 'streaming': {
        const latestTool = generation.toolActivity[generation.toolActivity.length - 1];
        return activity(latestTool?.status === 'pending_approval' ? 'awaiting_approval' : 'generating');
      }
      case 'done':
        return unread ? activity('unread') : undefined;
      case 'error':
        return activity('error');
      case 'cancelled':
        return activity('cancelled');
      default:
        break;
    }
  }
  if (unread) return activity('unread');
  if (entry.activeGeneration) return activity('generating');
  if (entry.lastAssistantStatus === 'error') return activity('error');
  if (entry.lastAssistantStatus === 'cancelled') return activity('cancelled');
  return undefined;
}
