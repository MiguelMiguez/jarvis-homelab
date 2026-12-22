import type { ReactNode } from 'react';
import type { Size } from '../../types';

export interface ModalProps {
  open: boolean;
  /** Called on Esc, backdrop click or the close button (unless `dismissible` is false). */
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: Size;
  /** False while a blocking operation runs (no Esc/backdrop/close button). */
  dismissible?: boolean;
  closeOnBackdrop?: boolean;
  closeLabel?: string;
  /** Visual tone of the header icon area. */
  tone?: 'default' | 'danger';
  icon?: ReactNode;
  className?: string;
}
