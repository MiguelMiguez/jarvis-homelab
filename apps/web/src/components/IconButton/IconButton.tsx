import type { MouseEvent } from 'react';
import { cx } from '../../utils/classNames';
import type { IconButtonProps } from './types';
import './IconButton.css';

export const IconButton = ({
  icon: Icon,
  label,
  variant = 'ghost',
  size = 'md',
  pressed,
  showTooltip = true,
  loading = false,
  softDisabled = false,
  disabled,
  onClick,
  type = 'button',
  className,
  ...rest
}: IconButtonProps) => {
  const handleClick = softDisabled
    ? (event: MouseEvent<HTMLButtonElement>) => event.preventDefault()
    : onClick;

  return (
    <button
      {...rest}
      type={type}
      className={cx('icon-button', `icon-button--${variant}`, `icon-button--${size}`, loading && 'icon-button--loading', className)}
      aria-label={label}
      aria-pressed={pressed}
      aria-busy={loading || undefined}
      aria-disabled={softDisabled || undefined}
      disabled={disabled || loading}
      title={showTooltip ? label : undefined}
      onClick={handleClick}
    >
      {loading ? (
        <span className="icon-button__spinner" aria-hidden="true" />
      ) : (
        <Icon className="icon-button__icon" aria-hidden="true" />
      )}
    </button>
  );
};
