import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  /** Call to action (Button, link...). */
  action?: ReactNode;
  size?: 'sm' | 'md';
  className?: string;
}
