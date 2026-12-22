import { cx } from '../../utils/classNames';
import type { SplitViewProps } from './types';
import './SplitView.css';

/**
 * Master/detail panel: sidebar + main pane (header, scrollable content, pinned footer) side by side
 * on desktop. Below --breakpoint-md (tokens in index.css) it shows the sidebar OR the detail.
 */
export const SplitView = ({ ariaLabel, mode, sidebar, header, content, footer, className }: SplitViewProps) => (
  <section className={cx('split-view', `split-view--${mode}`, className)} aria-label={ariaLabel}>
    <aside className="split-view__sidebar">{sidebar}</aside>
    <div className="split-view__main">
      {header && <div className="split-view__header">{header}</div>}
      <div className="split-view__content">{content}</div>
      {footer && <div className="split-view__footer">{footer}</div>}
    </div>
  </section>
);
