import { AlertCircle, Ban } from 'lucide-react';
import { cx } from '../../utils/classNames';
import { IconButton } from '../IconButton';
import type { MessageBubbleProps } from './types';
import './MessageBubble.css';

/** One chat message. Content is plain text (white-space preserved by CSS), never parsed as HTML. */
export const MessageBubble = ({
  sender,
  author,
  content,
  timestamp,
  dateTime,
  meta,
  status = 'complete',
  statusText,
  avatarIcon: Avatar,
  actions,
  className,
}: MessageBubbleProps) => {
  const streaming = status === 'streaming' || status === 'pending';
  const hasActions = actions !== undefined && actions.length > 0;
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
        <div className="message-bubble__content">
          {content}
          {streaming && <span className="message-bubble__caret" aria-hidden="true" />}
        </div>
        {status === 'pending' && !content && statusText && <p className="message-bubble__pending">{statusText}</p>}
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
