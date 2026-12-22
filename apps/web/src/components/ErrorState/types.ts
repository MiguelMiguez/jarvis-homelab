import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface ErrorStateProps {
  title?: string;
  message: ReactNode;
  icon?: LucideIcon;
  /** Shows a retry button when provided. */
  onRetry?: () => void;
  retryLabel?: string;
  /** Secondary technical detail (e.g. request id), rendered in mono. */
  details?: string;
  /** Extra actions next to retry. */
  action?: ReactNode;
  size?: 'sm' | 'md';
  className?: string;
}
