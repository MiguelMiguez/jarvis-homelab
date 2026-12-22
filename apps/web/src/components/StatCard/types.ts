import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { StatusVariant, TrendDirection, TrendSentiment } from '../../types';

export interface StatCardTrend {
  direction: TrendDirection;
  /** Pre-formatted change, e.g. "+4 %". */
  value: string;
  /** Context, e.g. "vs. hace 1 h". */
  label?: string;
  /** Color meaning; defaults to neutral (direction alone does not say good/bad). */
  sentiment?: TrendSentiment;
}

export interface StatCardProps {
  label: string;
  /** Pre-formatted value; null renders a placeholder dash. */
  value: string | number | null;
  unit?: string;
  icon?: LucideIcon;
  trend?: StatCardTrend;
  /** Accent color of the card + optional badge. */
  status?: StatusVariant;
  statusLabel?: string;
  description?: ReactNode;
  /** Extra content under the value (e.g. a ProgressBar). */
  children?: ReactNode;
  loading?: boolean;
  className?: string;
}
