import { AlertCircle, Ban } from 'lucide-react';
import { useMemo } from 'react';
import { cx } from '../../utils/classNames';
import { parseMessageMarkdown } from '../../utils/markdown';
import { IconButton } from '../IconButton';
import { MarkdownContent } from '../MarkdownContent';
import type { MessageBubbleProps } from './types';
import './MessageBubble.css';

/**
 * One chat message. `plain` content is a text node (white-space preserved by CSS); `markdown`
 * content is parsed into a typed AST and rendered as React elements. Never parsed as HTML.
 */
export const MessageBubble = ({
  sender,
  author,
  content,
  format = 'plain',
  timestamp,
  dateTime,
  meta,
  beforeContent,
  status = 'complete',
  statusText,
  avatarIcon: Avatar,
  actions,
  className,
}: MessageBubbleProps) => {
  const streaming = status === 'streaming' || status === 'pending';
  const hasActions = actions !== undefined && actions.length > 0;
  const blocks = useMemo(() => (format === 'markdown' ? parseMessageMarkdown(content) : null), [content, format]);
  const caret = streaming ? <span className="message-bubble__caret" aria-hidden="true" /> : null;
  return (
    <article
      className={cx('message-bubble', `message-bubble--${sender}`, `message-bubble--${status}`, className)}
      aria-busy={streaming || undefined}
      aria-label={`${author}${timestamp ? `, ${timestamp}` : ''}`}
    >
      {Avatar && (
        <span className="message-bubble__avatar" aria-hidden="true">
          <Avatar />
        </span>
      )}
      <div className="message-bubble__body">
        <header className="message-bubble__header">
          <span className="message-bubble__author">{author}</span>
          {timestamp && (
            <time className="message-bubble__time" dateTime={dateTime}>
              {timestamp}
            </time>
          )}
        </header>
        {beforeContent}
        {blocks ? (
          <MarkdownContent className="message-bubble__content message-bubble__content--markdown" blocks={blocks} trailing={caret} />
        ) : (
          <div className="message-bubble__content">
            {content}
            {caret}
          </div>
        )}
        {(status === 'pending' || status === 'streaming') && !content && !beforeContent && statusText && (
          <p className="message-bubble__pending">{statusText}</p>
        )}
        {(status === 'error' || status === 'cancelled') && statusText && (
          <output className={cx('message-bubble__status', `message-bubble__status--${status}`)}>
            {status === 'error' ? <AlertCircle aria-hidden="true" /> : <Ban aria-hidden="true" />}
            {statusText}
          </output>
        )}
        {(meta || hasActions) && (
          <footer className="message-bubble__footer">
            {meta && <div className="message-bubble__meta">{meta}</div>}
            {hasActions && (
              <div className="message-bubble__actions">
                {actions.map(({ id, ...action }) => (
                  <IconButton key={id} size="sm" {...action} />
                ))}
              </div>
            )}
          </footer>
        )}
      </div>
    </article>
  );
};
