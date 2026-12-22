import type { ReactNode } from 'react';

export interface KeyValueItem {
  /** Stable key; defaults to the label. */
  id?: string;
  label: string;
  value: ReactNode;
  /** Monospace value (ids, paths, hashes). */
  mono?: boolean;
  /** Spans every column. */
  fullWidth?: boolean;
}

export interface KeyValueListProps {
  items: readonly KeyValueItem[];
  columns?: 1 | 2 | 3;
  dense?: boolean;
  className?: string;
}
