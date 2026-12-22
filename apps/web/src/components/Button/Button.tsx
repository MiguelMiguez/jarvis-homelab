import { cx } from '../../utils/classNames';
import type { ButtonProps } from './types';
import './Button.css';

export const Button = ({
  children,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  iconPosition = 'start',
  loading = false,
  fullWidth = false,
  truncate = false,
  disabled,
  type = 'button',
  className,
  ...rest
}: ButtonProps) => {
  const showStartIcon = !loading && Icon && iconPosition === 'start';
  const showEndIcon = !loading && Icon && iconPosition === 'end';

  return (
    <button
      {...rest}
      type={type}
      className={cx(
        'button',
        `button--${variant}`,
        `button--${size}`,
        fullWidth && 'button--full-width',
        truncate && 'button--truncate',
        loading && 'button--loading',
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading && <span className="button__spinner" aria-hidden="true" />}
      {showStartIcon && <Icon className="button__icon" aria-hidden="true" />}
      {children !== undefined && <span className="button__label">{children}</span>}
      {showEndIcon && <Icon className="button__icon" aria-hidden="true" />}
    </button>
  );
};
