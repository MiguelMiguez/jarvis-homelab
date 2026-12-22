import { cx } from '../../utils/classNames';
import type { StatusBadgeProps } from './types';
import './StatusBadge.css';

export const StatusBadge = ({
  label,
  variant = 'neutral',
  size = 'md',
  dot = false,
  icon: Icon,
  className,
}: StatusBadgeProps) => (
  <span className={cx('status-badge', `status-badge--${variant}`, `status-badge--${size}`, className)}>
    {dot && <span className="status-badge__dot" aria-hidden="true" />}
    {Icon && <Icon className="status-badge__icon" aria-hidden="true" />}
    <span className="status-badge__label">{label}</span>
  </span>
);
