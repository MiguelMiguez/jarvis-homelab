import { Children, useLayoutEffect, useRef } from 'react';
import { cx } from '../../utils/classNames';
import type { MessageListProps } from './types';
import './MessageList.css';

/** Distance from the bottom (px) under which new content keeps auto-scrolling. */
const STICK_TO_BOTTOM_THRESHOLD = 96;

/**
 * Scrollable chat log (role="log"). Auto-scrolls on new content only if the user is already near
 * the bottom, so reading older messages is not interrupted.
 */
export const MessageList = ({ children, ariaLabel, scrollKey, busy = false, emptyState, className }: MessageListProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  useLayoutEffect(() => {
    const node = ref.current;
    // `instant`: CSS smooth scrolling would animate on every streamed delta and lag behind.
    if (node && stickToBottom.current) node.scrollTo({ top: node.scrollHeight, behavior: 'instant' });
  }, [scrollKey]);

  const handleScroll = () => {
    const node = ref.current;
    if (!node) return;
    stickToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < STICK_TO_BOTTOM_THRESHOLD;
  };

  // toArray drops null/booleans from conditional children (`{cond && …}`); count() would not.
  const isEmpty = Children.toArray(children).length === 0;

  return (
    <div
      ref={ref}
      className={cx('message-list', className)}
      role="log"
      aria-label={ariaLabel}
      aria-live="polite"
      aria-busy={busy || undefined}
      // Scrollable region must be keyboard-reachable (WCAG 2.1.1 / axe scrollable-region-focusable).
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      onScroll={handleScroll}
    >
      {isEmpty ? <div className="message-list__empty">{emptyState}</div> : children}
    </div>
  );
};
