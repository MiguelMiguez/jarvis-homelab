import type { LucideIcon } from 'lucide-react';
import type { StatusVariant } from '../../types';

export interface StatusBadgeProps {
  label: string;
  variant?: StatusVariant;
  size?: 'sm' | 'md';
  /** Leading status dot (e.g. service up/down). */
  dot?: boolean;
  icon?: LucideIcon;
  className?: string;
}
