import { Check, MessageSquare, Pencil, Search, X } from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { cx } from '../../utils/classNames';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { IconButton } from '../IconButton';
import { IndicatorDot, type IndicatorDotTone } from '../IndicatorDot';
import { Input } from '../Input';
import { Loader } from '../Loader';
import type {
  ConversationListItem,
  ConversationListItemStatus,
  ConversationListProps,
  ConversationListStatusKind,
} from './types';
import './ConversationList.css';

const STATUS_TONES: Record<Exclude<ConversationListStatusKind, 'generating'>, IndicatorDotTone> = {
  awaiting_approval: 'warning',
  unread: 'accent',
  error: 'danger',
  cancelled: 'neutral',
};

/** Spinner while generating, colored dot otherwise; the label is announced with the item. */
const ItemStatus = ({ status }: { status: ConversationListItemStatus }) => (
  <span className={cx('conversation-list__status', `conversation-list__status--${status.kind}`)}>
    {status.kind === 'generating' ? (
      <>
        <span className="conversation-list__spinner" aria-hidden="true" />
        <span className="sr-only">{status.label}</span>
      </>
    ) : (
      <IndicatorDot tone={STATUS_TONES[status.kind]} label={status.label} />
    )}
  </span>
);

interface RenameFormProps {
  item: ConversationListItem;
  maxLength: number;
  onSave: (title: string) => void;
  onCancel: () => void;
}

const RenameForm = ({ item, maxLength, onSave, onCancel }: RenameFormProps) => {
  const [value, setValue] = useState(item.title);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = value.trim();
    if (title && title !== item.title) onSave(title);
    else onCancel();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <form className="conversation-list__rename" onSubmit={handleSubmit}>
      <input
        className="conversation-list__rename-input"
        aria-label="Nuevo título"
        value={value}
        maxLength={maxLength}
        // Inline edit started by the user: moving focus into the field is expected.
        // oxlint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <IconButton icon={Check} label="Guardar título" size="sm" type="submit" />
      <IconButton icon={X} label="Cancelar" size="sm" onClick={onCancel} />
    </form>
  );
};

/** Selectable list of threads with optional inline rename and "load more". */
export const ConversationList = ({
  items,
  activeId,
  onSelect,
  onRename,
  search,
  ariaLabel,
  untitledLabel = 'Sin título',
  renameLabel = 'Renombrar',
  maxTitleLength = 200,
  loading = false,
  error,
  onRetry,
  emptyLabel = 'Sin conversaciones',
  emptyIcon = MessageSquare,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  primaryAction,
  className,
}: ConversationListProps) => {
  const [editingId, setEditingId] = useState<string | null>(null);

  const renderBody = () => {
    if (loading && items.length === 0) return <Loader size="sm" label="Cargando conversaciones…" />;
    if (error && items.length === 0) return <ErrorState size="sm" message={error} onRetry={onRetry} />;
    if (items.length === 0) return <EmptyState size="sm" icon={emptyIcon} title={emptyLabel} />;
    return (
      <ul className="conversation-list__items">
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <li key={item.id} className={cx('conversation-list__item', active && 'conversation-list__item--active')}>
              {editingId === item.id && onRename ? (
                <RenameForm
                  item={item}
                  maxLength={maxTitleLength}
                  onCancel={() => setEditingId(null)}
                  onSave={(title) => {
                    setEditingId(null);
                    void onRename(item.id, title);
                  }}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className="conversation-list__select"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onSelect(item.id)}
                  >
                    <span className="conversation-list__heading">
                      <span className="conversation-list__title">{item.title || untitledLabel}</span>
                      {item.status && <ItemStatus status={item.status} />}
                    </span>
                    {item.subtitle && <span className="conversation-list__subtitle">{item.subtitle}</span>}
                  </button>
                  {item.badge && (
                    <span className="conversation-list__badge">
                      <item.badge.icon aria-hidden="true" />
                      <span className="sr-only">{item.badge.label}</span>
                    </span>
                  )}
                  {onRename && (
                    <IconButton
                      icon={Pencil}
                      label={`${renameLabel}: ${item.title || untitledLabel}`}
                      size="sm"
                      className="conversation-list__edit"
                      onClick={() => setEditingId(item.id)}
                    />
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <nav className={cx('conversation-list', className)} aria-label={ariaLabel}>
      {(primaryAction || search) && (
        <div className="conversation-list__header">
          {primaryAction && (
            <Button icon={primaryAction.icon} fullWidth onClick={primaryAction.onClick} disabled={primaryAction.disabled}>
              {primaryAction.label}
            </Button>
          )}
          {search && (
            <Input
              type="search"
              icon={Search}
              aria-label={search.ariaLabel ?? 'Buscar conversaciones'}
              placeholder={search.placeholder ?? 'Buscar…'}
              value={search.value}
              onChange={(event) => search.onChange(event.target.value)}
            />
          )}
        </div>
      )}
      <div className="conversation-list__body">
        {renderBody()}
        {hasMore && onLoadMore && items.length > 0 && (
          <div className="conversation-list__more">
            <Button variant="ghost" size="sm" fullWidth loading={loadingMore} onClick={onLoadMore}>
              Cargar más
            </Button>
          </div>
        )}
      </div>
    </nav>
  );
};
