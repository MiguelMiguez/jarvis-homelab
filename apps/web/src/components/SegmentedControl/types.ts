import type { LucideIcon } from 'lucide-react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
  /** Tooltip, e.g. why an option is disabled. */
  title?: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Group label (visually hidden unless `showLegend`). */
  legend: string;
  showLegend?: boolean;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
}
