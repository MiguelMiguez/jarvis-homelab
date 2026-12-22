import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import type { Size } from '../../types';

export type IconButtonVariant = 'ghost' | 'subtle' | 'primary' | 'danger';

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  icon: LucideIcon;
  /** Required accessible name (also used as tooltip unless `showTooltip` is false). */
  label: string;
  variant?: IconButtonVariant;
  size?: Size;
  /** Toggle buttons: sets aria-pressed. */
  pressed?: boolean;
  showTooltip?: boolean;
}
