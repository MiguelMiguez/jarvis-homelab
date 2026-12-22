import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface TabItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
  /** Small trailing content (counter badge). */
  badge?: ReactNode;
}

export interface TabsProps {
  items: readonly TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  /** Accessible name of the tablist. */
  ariaLabel: string;
  /** Shared with TabPanel to link tab <-> panel ids. */
  idPrefix: string;
  variant?: 'line' | 'pill';
  fullWidth?: boolean;
  className?: string;
}

export interface TabPanelProps {
  idPrefix: string;
  tabId: string;
  activeId: string;
  children: ReactNode;
  /** Keep inactive panels mounted (hidden) to preserve their state. */
  keepMounted?: boolean;
  className?: string;
}
