import type { ReactNode } from 'react';
import type { MessageBlock } from '../../interfaces';

export interface MarkdownContentProps {
  /** Parsed AST from `parseMessageMarkdown`; rendered as React elements only. */
  blocks: readonly MessageBlock[];
  /** Appended at the end of the last rendered text (e.g. streaming caret). */
  trailing?: ReactNode;
  /** Forwarded to every code block's copy button. */
  onCopyCode?: (code: string) => void;
  className?: string;
}
