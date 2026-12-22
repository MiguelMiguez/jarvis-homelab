import type { ChartTooltipProps } from './types';
import './ChartTooltip.css';

/**
 * Themed tooltip body for Recharts (`<Tooltip content={...} />`). Replaces the default tooltip,
 * which relies on inline styles; colors come from CSS tokens and the swatch uses an SVG fill.
 */
export const ChartTooltip = ({ active = false, title, items, total }: ChartTooltipProps) => {
  if (!active || items.length === 0) return null;
  return (
    <div className="chart-tooltip">
      {title && <p className="chart-tooltip__title">{title}</p>}
      <ul className="chart-tooltip__items">
        {items.map((item) => (
          <li key={item.key} className="chart-tooltip__item">
            {item.color && (
              <svg className="chart-tooltip__swatch" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
                <rect width="10" height="10" rx="2" fill={item.color} />
              </svg>
            )}
            <span className="chart-tooltip__label">{item.label}</span>
            <span className="chart-tooltip__value">{item.value}</span>
          </li>
        ))}
      </ul>
      {total && (
        <p className="chart-tooltip__total">
          <span>{total.label}</span>
          <span className="chart-tooltip__value">{total.value}</span>
        </p>
      )}
    </div>
  );
};
