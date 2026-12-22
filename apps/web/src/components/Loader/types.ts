import type { Size } from '../../types';

export interface LoaderProps {
  /** Accessible status text; visible unless `hideLabel`. */
  label?: string;
  hideLabel?: boolean;
  size?: Size;
  /** inline: next to content · block: centered in its container · page: fills the viewport. */
  layout?: 'inline' | 'block' | 'page';
  className?: string;
}
