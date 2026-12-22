import { cx } from '../../utils/classNames';
import type { GaugeProps } from './types';
import './Gauge.css';

/* SVG geometry in viewBox units (not CSS sizes): a 270° arc open at the bottom. */
const VIEWBOX = 120;
const CENTER = VIEWBOX / 2;
const RADIUS = 50;
const STROKE = 10;
const SWEEP = 0.75;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const ARC_LENGTH = CIRCUMFERENCE * SWEEP;
const ROTATION = 135;

export const Gauge = ({
  value,
  min = 0,
  max = 100,
  label,
  unit,
  valueText,
  variant = 'accent',
  size = 'md',
  description,
  className,
}: GaugeProps) => {
  const clamped = Math.min(Math.max(value, min), max);
  const ratio = max > min ? (clamped - min) / (max - min) : 0;
  const display = valueText ?? String(Math.round(clamped));
  const ariaValueText = unit ? `${display} ${unit}` : display;

  return (
    <figure className={cx('gauge', `gauge--${variant}`, `gauge--${size}`, className)}>
      <div className="gauge__dial">
        {/* Native meter carries the semantics; the SVG dial is decorative. */}
        <meter className="sr-only" min={min} max={max} value={clamped} aria-label={label}>
          {ariaValueText}
        </meter>
        <svg className="gauge__svg" viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`} aria-hidden="true" focusable="false">
          <circle
            className="gauge__track"
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${ARC_LENGTH} ${CIRCUMFERENCE}`}
            transform={`rotate(${ROTATION} ${CENTER} ${CENTER})`}
          />
          <circle
            className="gauge__value"
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${ARC_LENGTH * ratio} ${CIRCUMFERENCE}`}
            transform={`rotate(${ROTATION} ${CENTER} ${CENTER})`}
          />
        </svg>
        <span className="gauge__center" aria-hidden="true">
          <span className="gauge__number">{display}</span>
          {unit && <span className="gauge__unit">{unit}</span>}
        </span>
      </div>
      <figcaption className="gauge__caption">
        <span className="gauge__label">{label}</span>
        {description && <span className="gauge__description">{description}</span>}
      </figcaption>
    </figure>
  );
};
