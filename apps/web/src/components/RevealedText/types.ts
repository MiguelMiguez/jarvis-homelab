import type { InvisibleCharSegment, TextSegment } from '../../interfaces';

export interface RevealedTextProps {
  /** Output of `segmentInvisibleChars`; text runs render as text nodes, the rest as markers. */
  segments: readonly TextSegment[];
  /** Tooltip for each marker. Defaults to "Carácter invisible U+XXXX (kind)". */
  getMarkerTitle?: (segment: InvisibleCharSegment) => string;
  /** Extra class for every marker. */
  markerClassName?: string;
}
