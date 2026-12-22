import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export type BannerVariant = 'info' | 'success' | 'warning' | 'danger';

export interface BannerProps {
  /** danger -> role=alert; others -> role=status. */
  variant?: BannerVariant;
  title?: string;
  children?: ReactNode;
  /** Defaults to an icon matching the variant. */
  icon?: LucideIcon;
  /** Right-aligned actions (retry button, link...). */
  actions?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
}
