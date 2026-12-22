import { AlertTriangle, CheckCircle2, Info, X, XCircle, type LucideIcon } from 'lucide-react';
import { cx } from '../../utils/classNames';
import type { BannerProps, BannerVariant } from './types';
import './Banner.css';

const ICONS: Record<BannerVariant, LucideIcon> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
};

/** Inline, persistent message (unlike toasts): warnings, degraded state, stale data. */
export const Banner = ({
  variant = 'info',
  title,
  children,
  icon,
  actions,
  onDismiss,
  dismissLabel = 'Descartar',
  className,
}: BannerProps) => {
  const Icon = icon ?? ICONS[variant];
  return (
    <div className={cx('banner', `banner--${variant}`, className)} role={variant === 'danger' ? 'alert' : 'status'}>
      <Icon className="banner__icon" aria-hidden="true" />
      <div className="banner__content">
        {title && <p className="banner__title">{title}</p>}
        {children && <div className="banner__body">{children}</div>}
      </div>
      {actions && <div className="banner__actions">{actions}</div>}
      {onDismiss && (
        <button type="button" className="banner__dismiss" onClick={onDismiss} aria-label={dismissLabel}>
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
};
