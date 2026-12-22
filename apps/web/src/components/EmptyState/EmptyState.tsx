import { Inbox } from 'lucide-react';
import { cx } from '../../utils/classNames';
import type { EmptyStateProps } from './types';
import './EmptyState.css';

export const EmptyState = ({
  title,
  description,
  icon: Icon = Inbox,
  action,
  size = 'md',
  className,
}: EmptyStateProps) => (
  <div className={cx('empty-state', `empty-state--${size}`, className)}>
    <span className="empty-state__icon" aria-hidden="true">
      <Icon />
    </span>
    <p className="empty-state__title">{title}</p>
    {description && <div className="empty-state__description">{description}</div>}
    {action && <div className="empty-state__action">{action}</div>}
  </div>
);
