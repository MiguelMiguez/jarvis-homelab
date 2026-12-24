import type { ReactNode } from 'react';
import type { InvisibleCharsReport } from '../../interfaces';

export interface CodeBlockProps {
  /**
   * Raw (untrusted) code. Rendered as React text nodes inside <pre><code> (never interpreted as
   * HTML); invisible/bidi characters are shown as `U+XXXX` markers instead of acting invisibly.
   */
  code: string;
  /** Language label shown in the header (`bash`, `ts`...). Null/absent → generic label. */
  language?: string | null;
  /** Called after the code was copied successfully, with the exact (sanitized) text copied. */
  onCopy?: (code: string) => void;
  /** Rendered right after the code inside <code> (e.g. a streaming caret). */
  trailing?: ReactNode;
  /** Label for unlabeled blocks. */
  fallbackLanguageLabel?: string;
  /** Visible warning text when invisible characters were found (and stripped from the copy). */
  formatInvisibleCharsWarning?: (report: InvisibleCharsReport) => string;
  /** Tooltip / screen-reader detail for the warning. */
  formatInvisibleCharsDetail?: (report: InvisibleCharsReport) => string;
  className?: string;
}
