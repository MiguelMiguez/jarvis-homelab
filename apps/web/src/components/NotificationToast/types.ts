import type { NotificationItem } from '../../interfaces';

export interface NotificationToastProps {
  items: readonly NotificationItem[];
  onDismiss: (id: number) => void;
  dismissLabel?: string;
  position?: 'top-right' | 'bottom-right';
}
