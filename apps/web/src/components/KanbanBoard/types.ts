import type { StatusVariant } from '../../types';
import type { IconButtonAction } from '../IconButton';
import type { StatusBadgeProps } from '../StatusBadge';

export interface KanbanColumnConfig {
  id: string;
  title: string;
  badgeVariant?: StatusVariant;
  emptyLabel?: string;
  addLabel?: string;
  onAdd?: () => void;
}

export interface KanbanCardItem {
  id: string;
  columnId: string;
  title: string;
  subtitle?: string;
  description?: string;
  badges?: readonly StatusBadgeProps[];
  meta?: string;
  highlighted?: boolean;
  draggable?: boolean;
  actions?: readonly IconButtonAction[];
}

export interface KanbanBoardProps {
  ariaLabel: string;
  columns: readonly KanbanColumnConfig[];
  cards: readonly KanbanCardItem[];
  onSelectCard: (cardId: string) => void;
  onMoveCard?: (cardId: string, targetColumnId: string) => void;
  className?: string;
}
