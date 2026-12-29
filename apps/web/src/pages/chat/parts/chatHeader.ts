import { Lock } from 'lucide-react';
import type { PageHeaderBadge } from '../../../components/PageHeader';
import type { ConversationSensitivity, PendingReply } from '../../../interfaces';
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
    const label = pending.cancelling ? 'Deteniendo…' : pending.resumed ? 'Reanudando…' : 'Procesando…';
    badges.push({ id: 'progress', size: 'sm', dot: true, label, variant: 'info' });
  }
  if (pending?.status === 'streaming') {
    const label = pending.cancelling
      ? 'Deteniendo…'
      : pending.liveStatus?.label
        ? pending.liveStatus.label
        : `Generando · ${pending.model ?? ''}`.trim();
    badges.push({ id: 'progress', size: 'sm', dot: true, label, variant: 'accent' });
  }
  return badges;
}
