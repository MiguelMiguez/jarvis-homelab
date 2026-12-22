import { cx } from '../../utils/classNames';
import type { LoaderProps } from './types';
import './Loader.css';

export const Loader = ({
  label = 'Cargando…',
  hideLabel = false,
  size = 'md',
  layout = 'block',
  className,
}: LoaderProps) => (
  <output className={cx('loader', `loader--${layout}`, `loader--${size}`, className)} aria-live="polite">
    <span className="loader__spinner" aria-hidden="true" />
    <span className={hideLabel ? 'sr-only' : 'loader__label'}>{label}</span>
  </output>
);
