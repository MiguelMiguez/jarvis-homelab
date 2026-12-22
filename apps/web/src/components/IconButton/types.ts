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
  /** Shows a spinner instead of the icon, disables the button and sets aria-busy. */
  loading?: boolean;
  /**
   * Unavailable but still focusable (aria-disabled), so the tooltip explaining why stays
   * reachable; clicks are ignored.
   */
  softDisabled?: boolean;
}

/**
 * Declarative icon action for components that render their own IconButtons (message actions,
 * composer controls...). Consumers pass configuration, never JSX.
 */
export interface IconButtonAction
  extends Pick<IconButtonProps, 'icon' | 'label' | 'variant' | 'size' | 'pressed' | 'loading' | 'softDisabled' | 'disabled'> {
  /** Stable key within the action list. */
  id: string;
  onClick?: () => void;
}
