import { cx } from '../../utils/classNames';
import type { IndicatorDotProps } from './types';
import './IndicatorDot.css';

/** Small status dot (e.g. "pending items") with an optional one-shot pulse. */
export const IndicatorDot = ({ tone = 'danger', size = 'sm', label, pulseKey, className }: IndicatorDotProps) => (
  <span className={cx('indicator-dot', `indicator-dot--${tone}`, `indicator-dot--${size}`, className)}>
    <span className="indicator-dot__core" aria-hidden="true" />
    {pulseKey ? <span key={pulseKey} className="indicator-dot__pulse" aria-hidden="true" /> : null}
    {label && <span className="sr-only">{label}</span>}
  </span>
);
