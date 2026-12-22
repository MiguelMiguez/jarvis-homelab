import type { ReactNode } from 'react';

export interface ChartTooltipItem {
  key: string;
  label: string;
  /** Pre-formatted value. */
  value: string;
  /** Series color (resolved token, used as an SVG fill attribute). */
  color?: string;
}

export interface ChartTooltipProps {
  active?: boolean;
  title?: ReactNode;
  items: readonly ChartTooltipItem[];
  /** Optional total row. */
  total?: { label: string; value: string };
}
