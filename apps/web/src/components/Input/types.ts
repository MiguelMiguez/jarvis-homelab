import type { LucideIcon } from 'lucide-react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import type { Size } from '../../types';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: Size;
  /** Error styling + aria-invalid. */
  invalid?: boolean;
  /** Leading decorative icon. */
  icon?: LucideIcon;
  /** Trailing slot (unit, IconButton to reveal a password...). */
  endAdornment?: ReactNode;
}
