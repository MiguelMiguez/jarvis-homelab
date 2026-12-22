import { useId } from 'react';
import { cx } from '../../utils/classNames';
import type { SegmentedControlProps } from './types';
import './SegmentedControl.css';

/** Native radio group styled as segments: arrow-key navigation and semantics come for free. */
export const SegmentedControl = <T extends string>({
  options,
  value,
  onChange,
  legend,
  showLegend = false,
  size = 'md',
  disabled = false,
  className,
}: SegmentedControlProps<T>) => {
  const name = useId();
  return (
    <fieldset className={cx('segmented', `segmented--${size}`, className)} disabled={disabled}>
      <legend className={showLegend ? 'segmented__legend' : 'sr-only'}>{legend}</legend>
      <div className="segmented__track">
        {options.map((option) => {
          const Icon = option.icon;
          const checked = option.value === value;
          return (
            <label
              key={option.value}
              className={cx(
                'segmented__option',
                checked && 'segmented__option--checked',
                option.disabled && 'segmented__option--disabled',
              )}
              title={option.title}
            >
              <input
                type="radio"
                className="segmented__input"
                name={name}
                value={option.value}
                checked={checked}
                disabled={option.disabled}
                onChange={() => onChange(option.value)}
              />
              {Icon && <Icon className="segmented__icon" aria-hidden="true" />}
              <span>{option.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};
