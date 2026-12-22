import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface ConversationListItem {
  id: string;
  title: string;
  /** Secondary line (relative date...). */
  subtitle?: string;
  /** Small trailing marker (e.g. a lock icon for sensitive items). */
  badge?: ReactNode;
}

export interface ConversationListProps {
  items: readonly ConversationListItem[];
  activeId?: string;
  onSelect: (id: string) => void;
  /** Enables inline rename (Enter saves, Esc cancels). */
  onRename?: (id: string, title: string) => void | Promise<void>;
  ariaLabel: string;
  /** Placeholder when a title is empty. */
  untitledLabel?: string;
  renameLabel?: string;
  maxTitleLength?: number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyLabel?: string;
  emptyIcon?: LucideIcon;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** Top slot (new conversation button, filters). */
  header?: ReactNode;
  className?: string;
}
