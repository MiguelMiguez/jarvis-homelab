import type { ReactNode } from 'react';
import type { Size, StatusVariant } from '../../types';

export interface GaugeProps {
  value: number;
  min?: number;
  max?: number;
  /** Accessible name and caption under the dial. */
  label: string;
  unit?: string;
  /** Pre-formatted center text. Default: rounded value. */
  valueText?: string;
  variant?: StatusVariant;
  size?: Size;
  description?: ReactNode;
  className?: string;
}
