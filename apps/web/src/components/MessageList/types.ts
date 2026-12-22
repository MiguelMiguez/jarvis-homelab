import type { ReactNode } from 'react';

export interface MessageListProps {
  /** MessageBubble elements, oldest first. */
  children?: ReactNode;
  ariaLabel: string;
  /** Changes when content grows (message count, streamed length): keeps the view pinned to the bottom. */
  scrollKey?: string | number;
  /** A reply is being generated: screen readers wait until it settles (aria-busy). */
  busy?: boolean;
  /** Rendered when there are no children. */
  emptyState?: ReactNode;
  className?: string;
}
