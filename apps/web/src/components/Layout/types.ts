import type { ReactNode } from 'react';

export interface LayoutProps {
  /** Sidebar content (usually <Sidebar />). */
  sidebar: ReactNode;
  /** Top bar (usually <Header />). */
  header: ReactNode;
  children: ReactNode;
  /** Drawer state below --breakpoint-md; ignored on desktop where the sidebar is always visible. */
  sidebarOpen?: boolean;
  onSidebarClose?: () => void;
  /** id of the sidebar container (target of the header's aria-controls). */
  sidebarId?: string;
  skipLinkLabel?: string;
  closeSidebarLabel?: string;
  className?: string;
}
