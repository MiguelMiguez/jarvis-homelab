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
  type = 'button',
  className,
  ...rest
}: IconButtonProps) => (
  <button
    {...rest}
    type={type}
    className={cx('icon-button', `icon-button--${variant}`, `icon-button--${size}`, className)}
    aria-label={label}
    aria-pressed={pressed}
    title={showTooltip ? label : undefined}
  >
    <Icon className="icon-button__icon" aria-hidden="true" />
  </button>
);
