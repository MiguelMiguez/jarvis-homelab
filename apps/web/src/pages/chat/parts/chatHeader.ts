import { Lock } from 'lucide-react';
import type { PageHeaderBadge } from '../../../components/PageHeader';
import type { PendingReply } from '../../../hooks/chat/useChatThread';
import type { ConversationSensitivity } from '../../../interfaces';
import { SENSITIVITY_BADGE } from '../../../utils/labels';

/** Conversation header badges: sensitivity + reply progress. */
export function chatHeaderBadges(sensitivity: ConversationSensitivity, pending: PendingReply | null): PageHeaderBadge[] {
  const spec = SENSITIVITY_BADGE[sensitivity];
  const badges: PageHeaderBadge[] = [
    {
      id: 'sensitivity',
      size: 'sm',
      icon: sensitivity === 'sensitive' ? Lock : undefined,
      label: spec.label,
      variant: spec.variant,
    },
  ];
  if (pending?.status === 'connecting') {
    badges.push({ id: 'progress', size: 'sm', dot: true, label: 'Procesando…', variant: 'info' });
  }
  if (pending?.status === 'streaming') {
    badges.push({ id: 'progress', size: 'sm', dot: true, label: `Generando · ${pending.model ?? ''}`.trim(), variant: 'accent' });
  }
  return badges;
}
