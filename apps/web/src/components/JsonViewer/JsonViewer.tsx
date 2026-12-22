import { cx } from '../../utils/classNames';
import { toPrettyJson } from '../../utils/json';
import type { JsonViewerProps } from './types';
import './JsonViewer.css';

/** Read-only JSON block. Content is a text node inside <pre>: no HTML is ever interpreted. */
export const JsonViewer = ({ value, label, title, maxHeight = 'md', wrap = false, className }: JsonViewerProps) => (
  <figure className={cx('json-viewer', className)}>
    {title && <figcaption className="json-viewer__title">{title}</figcaption>}
    <pre
      className={cx('json-viewer__code', `json-viewer__code--${maxHeight}`, wrap && 'json-viewer__code--wrap')}
      // Scrollable region must be keyboard-reachable (WCAG 2.1.1 / axe scrollable-region-focusable).
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      aria-label={label}
    >
      {toPrettyJson(value)}
    </pre>
  </figure>
);
