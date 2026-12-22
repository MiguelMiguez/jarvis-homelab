import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { useId } from 'react';
import type { TrendDirection } from '../../types';
import { cx } from '../../utils/classNames';
import { StatusBadge } from '../StatusBadge';
import type { StatCardProps } from './types';
import './StatCard.css';

const TREND_ICONS = { up: TrendingUp, down: TrendingDown, flat: Minus } as const satisfies Record<
  TrendDirection,
  typeof Minus
>;

const TREND_SR_TEXT: Record<TrendDirection, string> = { up: 'Sube', down: 'Baja', flat: 'Sin cambios' };

export const StatCard = ({
  label,
  value,
  unit,
  icon: Icon,
  trend,
  status,
  statusLabel,
  description,
  children,
  loading = false,
  className,
}: StatCardProps) => {
  const labelId = useId();
  const TrendIcon = trend ? TREND_ICONS[trend.direction] : null;

  return (
    <article
      className={cx('stat-card', status && `stat-card--${status}`, className)}
      aria-labelledby={labelId}
      aria-busy={loading || undefined}
    >
      <header className="stat-card__header">
        <span id={labelId} className="stat-card__label">
          {label}
        </span>
        {Icon && (
          <span className="stat-card__icon" aria-hidden="true">
            <Icon />
          </span>
        )}
      </header>

      {loading ? (
        <span className="stat-card__skeleton" aria-hidden="true" />
      ) : (
        <p className="stat-card__value">
          <span className="stat-card__number">{value ?? '—'}</span>
          {unit && value !== null && <span className="stat-card__unit">{unit}</span>}
        </p>
      )}

      {(trend || statusLabel) && !loading && (
        <div className="stat-card__meta">
          {trend && TrendIcon && (
            <span className={cx('stat-card__trend', `stat-card__trend--${trend.sentiment ?? 'neutral'}`)}>
              <TrendIcon className="stat-card__trend-icon" aria-hidden="true" />
              <span className="sr-only">{TREND_SR_TEXT[trend.direction]}</span>
              <span>{trend.value}</span>
              {trend.label && <span className="stat-card__trend-label">{trend.label}</span>}
            </span>
          )}
          {statusLabel && <StatusBadge label={statusLabel} variant={status ?? 'neutral'} size="sm" dot />}
        </div>
      )}

      {children && <div className="stat-card__extra">{children}</div>}
      {description && <p className="stat-card__description">{description}</p>}
    </article>
  );
};
