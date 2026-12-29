import { Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { cx } from '../../utils/classNames';
import { IconButton } from '../IconButton';
import { StatusBadge } from '../StatusBadge';
import type { KanbanBoardProps, KanbanCardItem } from './types';
import './KanbanBoard.css';

const DRAG_DATA_KEY = 'text/plain';

/**
 * Generic, declarative Kanban board driven exclusively by props (no fetch, no raw HTML).
 * Supports native HTML5 drag-and-drop between columns plus accessible button selection.
 */
export const KanbanBoard = ({
  ariaLabel,
  columns,
  cards,
  onSelectCard,
  onMoveCard,
  className,
}: KanbanBoardProps) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [activeDropColumnId, setActiveDropColumnId] = useState<string | null>(null);
  const highlightedRef = useRef<HTMLDivElement | null>(null);

  const cardsByColumn = useMemo(() => {
    const map = new Map<string, KanbanCardItem[]>();
    for (const column of columns) {
      map.set(column.id, []);
    }
    for (const card of cards) {
      const bucket = map.get(card.columnId);
      if (bucket) bucket.push(card);
    }
    return map;
  }, [columns, cards]);

  const highlightedId = useMemo(() => cards.find((card) => card.highlighted)?.id ?? null, [cards]);

  useEffect(() => {
    if (!highlightedId || !highlightedRef.current) return;
    highlightedRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [highlightedId]);

  const handleDragStart = (event: DragEvent<HTMLDivElement>, card: KanbanCardItem) => {
    if (!card.draggable || !onMoveCard) return;
    setDraggingId(card.id);
    event.dataTransfer.setData(DRAG_DATA_KEY, card.id);
    event.dataTransfer.effectAllowed = 'move';
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setActiveDropColumnId(null);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, columnId: string) => {
    if (!onMoveCard) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (activeDropColumnId !== columnId) setActiveDropColumnId(columnId);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>, columnId: string) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    if (activeDropColumnId === columnId) setActiveDropColumnId(null);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, targetColumnId: string) => {
    event.preventDefault();
    const cardId = draggingId || event.dataTransfer.getData(DRAG_DATA_KEY);
    setDraggingId(null);
    setActiveDropColumnId(null);
    if (!onMoveCard || !cardId) return;
    const card = cards.find((item) => item.id === cardId);
    if (!card || !card.draggable || card.columnId === targetColumnId) return;
    onMoveCard(cardId, targetColumnId);
  };

  return (
    <section className={cx('kanban-board', className)} aria-label={ariaLabel}>
      {columns.map((column) => {
        const columnCards = cardsByColumn.get(column.id) ?? [];
        const isDropActive = activeDropColumnId === column.id && Boolean(onMoveCard);
        return (
          <div
            key={column.id}
            className={cx('kanban-board__column', isDropActive && 'kanban-board__column--drop-active')}
            data-drop-active={isDropActive ? 'true' : undefined}
            aria-label={column.title}
            onDragOver={(event) => handleDragOver(event, column.id)}
            onDragLeave={(event) => handleDragLeave(event, column.id)}
            onDrop={(event) => handleDrop(event, column.id)}
          >
            <header className="kanban-board__column-header">
              <div className="kanban-board__column-heading">
                <h2 className="kanban-board__column-title">{column.title}</h2>
                <StatusBadge
                  label={String(columnCards.length)}
                  variant={column.badgeVariant ?? 'neutral'}
                  size="sm"
                />
              </div>
              {column.onAdd && (
                <IconButton
                  icon={Plus}
                  label={column.addLabel ?? `Agregar en ${column.title}`}
                  variant="ghost"
                  size="sm"
                  onClick={column.onAdd}
                />
              )}
            </header>

            <div className="kanban-board__cards">
              {columnCards.length === 0 ? (
                <p className="kanban-board__empty">{column.emptyLabel ?? 'Sin elementos'}</p>
              ) : (
                columnCards.map((card) => {
                  const canDrag = Boolean(card.draggable && onMoveCard);
                  return (
                    <div
                      key={card.id}
                      ref={card.highlighted ? highlightedRef : undefined}
                      className={cx(
                        'kanban-board__card',
                        card.highlighted && 'kanban-board__card--highlighted',
                        draggingId === card.id && 'kanban-board__card--dragging',
                        canDrag && 'kanban-board__card--draggable',
                      )}
                      draggable={canDrag}
                      onDragStart={(event) => handleDragStart(event, card)}
                      onDragEnd={handleDragEnd}
                    >
                      <button
                        type="button"
                        className="kanban-board__card-trigger"
                        onClick={() => onSelectCard(card.id)}
                      >
                        <div className="kanban-board__card-head">
                          <span className="kanban-board__card-title">{card.title}</span>
                          {card.subtitle && <span className="kanban-board__card-subtitle">{card.subtitle}</span>}
                        </div>
                        {card.description && <p className="kanban-board__card-description">{card.description}</p>}
                        {card.badges && card.badges.length > 0 && (
                          <div className="kanban-board__card-badges">
                            {card.badges.map((badge, index) => (
                              <StatusBadge
                                key={`${card.id}-badge-${index}-${badge.label}`}
                                label={badge.label}
                                variant={badge.variant}
                                size={badge.size ?? 'sm'}
                                dot={badge.dot}
                                icon={badge.icon}
                                className={badge.className}
                              />
                            ))}
                          </div>
                        )}
                        {card.meta && <span className="kanban-board__card-meta">{card.meta}</span>}
                      </button>

                      {card.actions && card.actions.length > 0 && (
                        <div className="kanban-board__card-actions">
                          {card.actions.map((action) => (
                            <IconButton
                              key={action.id}
                              icon={action.icon}
                              label={action.label}
                              variant={action.variant ?? 'ghost'}
                              size={action.size ?? 'sm'}
                              pressed={action.pressed}
                              loading={action.loading}
                              softDisabled={action.softDisabled}
                              disabled={action.disabled}
                              onClick={(event) => {
                                event.stopPropagation();
                                action.onClick?.();
                              }}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
};
