import type { ReactNode } from 'react';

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
  className?: string;
}
