import { ChevronDown } from 'lucide-react';
import { cx } from '../../utils/classNames';
import type { SelectProps } from './types';
import './Select.css';

/** Native <select> (keyboard + screen reader support for free) with themed chrome. */
export const Select = ({
  options,
  placeholder,
  size = 'md',
  invalid = false,
  className,
  disabled,
  'aria-invalid': ariaInvalid,
  ...rest
}: SelectProps) => (
  <span
    className={cx('select', `select--${size}`, invalid && 'select--invalid', disabled && 'select--disabled', className)}
  >
    <select {...rest} disabled={disabled} className="select__control" aria-invalid={invalid || ariaInvalid || undefined}>
      {placeholder !== undefined && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
    <ChevronDown className="select__chevron" aria-hidden="true" />
  </span>
);
