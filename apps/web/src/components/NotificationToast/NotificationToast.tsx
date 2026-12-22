import { AlertTriangle, CheckCircle2, Info, X, XCircle, type LucideIcon } from 'lucide-react';
import type { NotificationType } from '../../types';
import { cx } from '../../utils/classNames';
import type { NotificationToastProps } from './types';
import './NotificationToast.css';

const ICONS: Record<NotificationType, LucideIcon> = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
};

/** Presentational toast stack. State lives in context/NotificationProvider (useNotification). */
export const NotificationToast = ({
  items,
  onDismiss,
  dismissLabel = 'Cerrar notificación',
  position = 'top-right',
}: NotificationToastProps) => (
  <div className={cx('toast-region', `toast-region--${position}`)} aria-live="polite" aria-relevant="additions">
    {items.map(({ id, type, title, message }) => {
      const Icon = ICONS[type];
      return (
        <div key={id} className={cx('toast', `toast--${type}`)} role={type === 'error' ? 'alert' : 'status'}>
          <Icon className="toast__icon" aria-hidden="true" />
          <div className="toast__content">
            {title && <p className="toast__title">{title}</p>}
            <p className="toast__message">{message}</p>
          </div>
          <button type="button" className="toast__close" onClick={() => onDismiss(id)} aria-label={dismissLabel}>
            <X aria-hidden="true" />
          </button>
        </div>
      );
    })}
  </div>
);
