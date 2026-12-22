import type { ReactNode } from 'react';
import type { Size } from '../../types';

export type CardVariant = 'default' | 'outlined' | 'elevated' | 'accent';
export type CardPadding = 'none' | Size;

export interface CardProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** Header-right slot (buttons, badges). */
  actions?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  variant?: CardVariant;
  padding?: CardPadding;
  as?: 'section' | 'article' | 'div';
  headingLevel?: 2 | 3 | 4;
  className?: string;
}
