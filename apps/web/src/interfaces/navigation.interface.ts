import type { LucideIcon } from 'lucide-react';
import type { UserRole } from './auth.interface';

/** Route-level navigation entry; filtered by role before reaching the Sidebar component. */
export interface AppNavItem {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  roles?: readonly UserRole[];
  /** Match only the exact path (for "/"). */
  end?: boolean;
}

export interface AppNavSection {
  id: string;
  label?: string;
  items: readonly AppNavItem[];
}
