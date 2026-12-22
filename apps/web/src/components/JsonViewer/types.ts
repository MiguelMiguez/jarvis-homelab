import type { Size } from '../../types';

export interface JsonViewerProps {
  /** Any value; rendered as indented JSON text (never as HTML). */
  value: unknown;
  /** Accessible name of the scrollable region. */
  label: string;
  /** Visible caption above the block. */
  title?: string;
  maxHeight?: Size;
  /** Wrap long lines instead of scrolling horizontally. */
  wrap?: boolean;
  className?: string;
}
