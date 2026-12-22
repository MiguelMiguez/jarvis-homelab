import { useId } from 'react';
import { cx } from '../../utils/classNames';
import type { ProgressBarProps } from './types';
import './ProgressBar.css';

/** Native <progress> (accessible by default), styled through pseudo-elements and tokens. */
export const ProgressBar = ({
  value,
  max = 100,
  label,
  hideLabel = false,
  valueText,
  showValue = true,
  variant = 'accent',
  size = 'md',
  className,
}: ProgressBarProps) => {
  const id = useId();
  const clamped = Math.min(Math.max(value, 0), max);
  const percent = max > 0 ? Math.round((clamped / max) * 100) : 0;
  const display = valueText ?? `${percent} %`;

  return (
    <div className={cx('progress-bar', `progress-bar--${variant}`, `progress-bar--${size}`, className)}>
      {(!hideLabel || showValue) && (
        <div className="progress-bar__header">
          <label htmlFor={id} className={hideLabel ? 'sr-only' : 'progress-bar__label'}>
            {label}
          </label>
          {showValue && (
            <span className="progress-bar__value" aria-hidden="true">
              {display}
            </span>
          )}
        </div>
      )}
      <progress id={id} className="progress-bar__track" value={clamped} max={max} aria-valuetext={display}>
        {display}
      </progress>
    </div>
  );
};
