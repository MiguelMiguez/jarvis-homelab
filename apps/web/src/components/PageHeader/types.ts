import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ButtonVariant } from '../Button';
import type { StatusBadgeProps } from '../StatusBadge';

/** `page`: top of a page. `compact`: header of a panel (smaller, single row, truncated title). */
export type PageHeaderSize = 'page' | 'compact';

export interface PageHeaderBadge extends StatusBadgeProps {
  /** Stable key within the badge list. */
  id: string;
}

export interface PageHeaderAction {
  /** Stable key within the action list. */
  id: string;
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  /** Variant of the labelled button (default `outline`). */
  variant?: ButtonVariant;
  /**
   * Below --breakpoint-md, render an icon-only button (label as tooltip) instead of the labelled
   * one. Requires `icon`.
   */
  collapsible?: boolean;
}

export interface PageHeaderBackAction {
  label: string;
  onClick: () => void;
  /** Only below --breakpoint-md (e.g. master/detail views, where the list is hidden). */
  compactOnly?: boolean;
}

export interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  /** Small label above the title (section / breadcrumb). */
  eyebrow?: string;
  /** Status badges under the title. */
  badges?: readonly PageHeaderBadge[];
  /** Back button before the title. */
  back?: PageHeaderBackAction;
  /** Right-aligned buttons, described by configuration. */
  actionItems?: readonly PageHeaderAction[];
  /** Right-aligned actions (buttons, filters). Prefer `actionItems` for plain buttons. */
  actions?: ReactNode;
  size?: PageHeaderSize;
  className?: string;
}
