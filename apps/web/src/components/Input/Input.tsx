import { cx } from '../../utils/classNames';
import type { InputProps } from './types';
import './Input.css';

export const Input = ({
  size = 'md',
  invalid = false,
  icon: Icon,
  endAdornment,
  className,
  disabled,
  type = 'text',
  'aria-invalid': ariaInvalid,
  ...rest
}: InputProps) => (
  <span
    className={cx(
      'input',
      `input--${size}`,
      invalid && 'input--invalid',
      disabled && 'input--disabled',
      Icon && 'input--with-icon',
      className,
    )}
  >
    {Icon && <Icon className="input__icon" aria-hidden="true" />}
    <input
      {...rest}
      type={type}
      disabled={disabled}
      className="input__control"
      aria-invalid={invalid || ariaInvalid || undefined}
    />
    {endAdornment && <span className="input__end">{endAdornment}</span>}
  </span>
);
