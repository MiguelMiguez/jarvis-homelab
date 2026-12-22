import { AlertTriangle, RotateCcw } from 'lucide-react';
import { cx } from '../../utils/classNames';
import { Button } from '../Button';
import type { ErrorStateProps } from './types';
import './ErrorState.css';

export const ErrorState = ({
  title = 'Ocurrió un error',
  message,
  icon: Icon = AlertTriangle,
  onRetry,
  retryLabel = 'Reintentar',
  details,
  action,
  size = 'md',
  className,
}: ErrorStateProps) => (
  <div className={cx('error-state', `error-state--${size}`, className)} role="alert">
    <span className="error-state__icon" aria-hidden="true">
      <Icon />
    </span>
    <p className="error-state__title">{title}</p>
    <div className="error-state__message">{message}</div>
    {details && <code className="error-state__details">{details}</code>}
    {(onRetry || action) && (
      <div className="error-state__actions">
        {onRetry && (
          <Button variant="secondary" size="sm" icon={RotateCcw} onClick={onRetry}>
            {retryLabel}
          </Button>
        )}
        {action}
      </div>
    )}
  </div>
);
