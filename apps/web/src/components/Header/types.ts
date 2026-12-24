import type { ReactNode } from 'react';
import type { IndicatorConfig } from '../IndicatorDot';

export interface HeaderProps {
  /** Left content after the menu button (section title, breadcrumbs, search...). */
  title?: ReactNode;
  /** Right-aligned actions (ThemeToggle, user menu...). */
  actions?: ReactNode;
  /** Shows the hamburger button (visible below --breakpoint-md). */
  onMenuToggle?: () => void;
  menuLabel?: string;
  menuExpanded?: boolean;
  /** id of the element the menu button controls (the sidebar). */
  menuControls?: string;
  /**
   * Status dot on the menu button (e.g. pending items in the hidden sidebar). Its `label` is
   * appended to the button's accessible name.
   */
  menuIndicator?: IndicatorConfig;
  className?: string;
}
