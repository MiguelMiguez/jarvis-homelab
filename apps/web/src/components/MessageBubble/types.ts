import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { IconButtonAction } from '../IconButton';

export type MessageBubbleSender = 'user' | 'assistant' | 'system' | 'tool';
export type MessageBubbleStatus = 'complete' | 'streaming' | 'pending' | 'error' | 'cancelled';
/** `plain`: text node with preserved whitespace. `markdown`: parsed into a safe React AST. */
export type MessageBubbleFormat = 'plain' | 'markdown';

export interface MessageBubbleProps {
  /** Who wrote it; drives alignment and styling. */
  sender: MessageBubbleSender;
  /** Display name of the author ("Vos", "JARVIS"...). */
  author: string;
  /** Message text. Plain by default; see `format`. Never interpreted as HTML. */
  content: string;
  /** How `content` is rendered (default `plain`). `markdown` → code blocks, lists, bold, links. */
  format?: MessageBubbleFormat;
  /** Pre-formatted time. */
  timestamp?: string;
  /** Machine-readable time for <time dateTime>. */
  dateTime?: string;
  /** Footer metadata (model, tokens...). */
  meta?: ReactNode;
  /** Optional collapsible block rendered above message content (e.g. ExecutionInspector). */
  beforeContent?: ReactNode;
  status?: MessageBubbleStatus;
  /** Text shown for pending/error/cancelled states. */
  statusText?: string;
  avatarIcon?: LucideIcon;
  /** Trailing icon actions (speak, copy...), rendered as small ghost IconButtons. */
  actions?: readonly IconButtonAction[];
  className?: string;
}
