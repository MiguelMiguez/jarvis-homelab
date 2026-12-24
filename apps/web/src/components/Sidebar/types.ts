import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { IndicatorConfig } from '../IndicatorDot';

export interface SidebarItem {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  /** Match only the exact path (for "/"). */
  end?: boolean;
  badge?: ReactNode;
  /** Status dot over the icon (e.g. pending items); its label is read with the link name. */
  indicator?: IndicatorConfig;
}

export interface SidebarSection {
  id: string;
  label?: string;
  items: readonly SidebarItem[];
}

export interface SidebarBrand {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
}

export interface SidebarProps {
  sections: readonly SidebarSection[];
  brand: SidebarBrand;
  /** Bottom slot (version, user card...). */
  footer?: ReactNode;
  /** Called after a link is activated (closes the mobile drawer). */
  onNavigate?: () => void;
  ariaLabel?: string;
  className?: string;
}
