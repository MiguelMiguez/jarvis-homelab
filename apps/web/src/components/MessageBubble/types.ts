import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { IconButtonAction } from '../IconButton';

export type MessageBubbleSender = 'user' | 'assistant' | 'system' | 'tool';
export type MessageBubbleStatus = 'complete' | 'streaming' | 'pending' | 'error' | 'cancelled';

export interface MessageBubbleProps {
  /** Who wrote it; drives alignment and styling. */
  sender: MessageBubbleSender;
  /** Display name of the author ("Vos", "JARVIS"...). */
  author: string;
  /** Plain text; rendered as a text node with preserved whitespace (no HTML/markdown). */
  content: string;
  /** Pre-formatted time. */
  timestamp?: string;
  /** Machine-readable time for <time dateTime>. */
  dateTime?: string;
  /** Footer metadata (model, tokens...). */
  meta?: ReactNode;
  status?: MessageBubbleStatus;
  /** Text shown for pending/error/cancelled states. */
  statusText?: string;
  avatarIcon?: LucideIcon;
  /** Trailing icon actions (speak, copy...), rendered as small ghost IconButtons. */
  actions?: readonly IconButtonAction[];
  className?: string;
}
