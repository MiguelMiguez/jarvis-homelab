import type { ReactNode } from 'react';

export type StackGap = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface StackProps {
  /** Components stacked vertically (Card, Table, Banner...). */
  children: ReactNode;
  /** Vertical spacing token between children. */
  gap?: StackGap;
  /** `section` for page roots; `div` for nested groups. */
  as?: 'div' | 'section';
  /** Accessible name (only meaningful with `as="section"`). */
  ariaLabel?: string;
  className?: string;
}
