import type { ReactElement, ReactNode } from 'react';
import type { Size } from '../../types';

export interface ChartCardProps {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  /** A single Recharts chart (LineChart, AreaChart...); it is wrapped in a ResponsiveContainer. */
  children: ReactElement;
  /** Plot height token (--chart-height-sm|md|lg). */
  height?: Size;
  loading?: boolean;
  /** Error text: replaces the plot with an ErrorState. */
  error?: string | null;
  onRetry?: () => void;
  isEmpty?: boolean;
  emptyLabel?: string;
  /** Text alternative for screen readers (charts are not accessible by themselves). */
  summary?: string;
  className?: string;
}
