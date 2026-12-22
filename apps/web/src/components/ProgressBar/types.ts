import type { StatusVariant } from '../../types';

export interface ProgressBarProps {
  value: number;
  max?: number;
  /** Visible label; always used as the accessible name. */
  label: string;
  hideLabel?: boolean;
  /** Pre-formatted value shown at the right, e.g. "6,2 / 16 GB". Default: percentage. */
  valueText?: string;
  showValue?: boolean;
  variant?: StatusVariant;
  size?: 'sm' | 'md';
  className?: string;
}
