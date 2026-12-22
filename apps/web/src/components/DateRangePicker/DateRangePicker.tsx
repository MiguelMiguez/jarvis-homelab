import { cx } from '../../utils/classNames';
import { FormField } from '../FormField';
import { Input } from '../Input';
import type { DateRangePickerProps } from './types';
import './DateRangePicker.css';

/**
 * Two native date inputs (keyboard + locale pickers for free). Values of the same native type
 * compare lexicographically, so the inverted-range check needs no parsing.
 */
export const DateRangePicker = ({
  value,
  onChange,
  type = 'date',
  fromLabel = 'Desde',
  toLabel = 'Hasta',
  legend,
  min,
  max,
  size = 'md',
  disabled = false,
  hint,
  className,
}: DateRangePickerProps) => {
  const inverted = Boolean(value.from && value.to && value.from > value.to);

  return (
    <fieldset className={cx('date-range-picker', className)} disabled={disabled}>
      <legend className="sr-only">{legend}</legend>
      <FormField label={fromLabel} hint={hint}>
        {(control) => (
          <Input
            {...control}
            type={type}
            size={size}
            value={value.from}
            min={min}
            max={value.to || max}
            onChange={(event) => onChange({ ...value, from: event.target.value })}
          />
        )}
      </FormField>
      <FormField label={toLabel} error={inverted ? 'Debe ser posterior a "Desde".' : null}>
        {(control) => (
          <Input
            {...control}
            type={type}
            size={size}
            value={value.to}
            min={value.from || min}
            max={max}
            invalid={inverted}
            onChange={(event) => onChange({ ...value, to: event.target.value })}
          />
        )}
      </FormField>
    </fieldset>
  );
};
