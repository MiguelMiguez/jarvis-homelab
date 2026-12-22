import type { SelectHTMLAttributes } from 'react';
import type { Size } from '../../types';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size' | 'children'> {
  options: readonly SelectOption[];
  /** Renders a disabled empty first option. */
  placeholder?: string;
  size?: Size;
  invalid?: boolean;
}
