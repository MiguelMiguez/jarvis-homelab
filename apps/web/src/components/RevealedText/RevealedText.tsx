import { Fragment } from 'react';
import type { InvisibleCharSegment } from '../../interfaces';
import { cx } from '../../utils/classNames';
import { INVISIBLE_CHAR_KIND_LABEL } from '../../utils/invisibleChars';
import type { RevealedTextProps } from './types';
import './RevealedText.css';

const defaultMarkerTitle = (segment: InvisibleCharSegment): string =>
  `Carácter invisible ${segment.label} (${INVISIBLE_CHAR_KIND_LABEL[segment.kind]})`;

/**
 * Renders text with hidden/bidi characters replaced by visible `U+XXXX` markers. No wrapper element:
 * it can be placed inside <code>/<p>. Markers are not selectable, so a manual selection copies the
 * same sanitized text as the copy button. Everything is React elements (no HTML injection).
 */
export const RevealedText = ({ segments, getMarkerTitle = defaultMarkerTitle, markerClassName }: RevealedTextProps) => (
  <>
    {segments.map((segment, index) =>
      segment.type === 'text' ? (
        <Fragment key={index}>{segment.text}</Fragment>
      ) : (
        <span
          key={index}
          className={cx('revealed-text__marker', `revealed-text__marker--${segment.kind}`, markerClassName)}
          title={getMarkerTitle(segment)}
        >
          {segment.label}
        </span>
      ),
    )}
  </>
);
