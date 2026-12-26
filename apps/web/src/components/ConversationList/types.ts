import type { LucideIcon } from 'lucide-react';

/** Small trailing marker: icon shown, label for screen readers (e.g. a lock for sensitive items). */
export interface ConversationListBadge {
  icon: LucideIcon;
  label: string;
}

/** Full-width button above the list (e.g. "new conversation"). */
export interface ConversationListAction {
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
}

export interface ConversationListItem {
  id: string;
  title: string;
  /** Secondary line (relative date...). */
  subtitle?: string;
  badge?: ConversationListBadge;
  /** Live state of the item (reply generating, new reply...), shown as spinner/dot + sr-only label. */
  status?: ConversationListItemStatus;
}

/**
 * Per-item activity: `generating` renders a small spinner; the others a colored IndicatorDot
 * (awaiting_approval → warning, unread → accent, error → danger, cancelled → neutral).
 */
export type ConversationListStatusKind = 'generating' | 'awaiting_approval' | 'unread' | 'error' | 'cancelled';

export interface ConversationListItemStatus {
  kind: ConversationListStatusKind;
  /** Accessible text, part of the item's button name (e.g. "Generando respuesta"). */
  label: string;
}

export interface ConversationListSearch {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
}

export interface ConversationListProps {
  items: readonly ConversationListItem[];
  activeId?: string;
  onSelect: (id: string) => void;
  /** Enables inline rename (Enter saves, Esc cancels). */
  onRename?: (id: string, title: string) => void | Promise<void>;
  /** Optional search box rendered below the primary action. */
  search?: ConversationListSearch;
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
  /** Primary button above the list. */
  primaryAction?: ConversationListAction;
  className?: string;
}
