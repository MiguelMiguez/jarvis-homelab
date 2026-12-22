import type { ReactNode } from 'react';

/** `master`: the sidebar is the primary view (no item selected). `detail`: an item is open. */
export type SplitViewMode = 'master' | 'detail';

export interface SplitViewProps {
  /** Accessible name of the region. */
  ariaLabel: string;
  mode: SplitViewMode;
  /** List/navigation component (ConversationList...). */
  sidebar: ReactNode;
  /** Header component of the main pane (PageHeader size="compact"...). */
  header?: ReactNode;
  /** Main pane body (MessageList...); grows and scrolls. Hidden below --breakpoint-md in `master` mode. */
  content: ReactNode;
  /** Pinned bottom component of the main pane (Composer...). */
  footer?: ReactNode;
  className?: string;
}
