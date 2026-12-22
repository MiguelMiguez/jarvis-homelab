import { cx } from '../../utils/classNames';
import type { StackProps } from './types';
import './Stack.css';

/** Vertical layout primitive: spacing between components comes from tokens, never from page CSS. */
export const Stack = ({ children, gap = 'md', as: Element = 'div', ariaLabel, className }: StackProps) => (
  <Element className={cx('stack', `stack--gap-${gap}`, className)} aria-label={ariaLabel}>
    {children}
  </Element>
);
