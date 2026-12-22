import { Volume2 } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessageBubble } from './MessageBubble';
import type { MessageBubbleProps } from './types';

const BASE: MessageBubbleProps = { sender: 'assistant', author: 'JARVIS', content: 'Hola' };

const render = (props: Partial<MessageBubbleProps> = {}) =>
  renderToStaticMarkup(createElement(MessageBubble, { ...BASE, ...props }));

describe('MessageBubble', () => {
  it('renders content as text and no actions by default', () => {
    const html = render({ content: '<b>x</b>' });
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('message-bubble__actions');
    expect(html).not.toContain('<button');
  });

  it('renders no actions container for an empty action list', () => {
    expect(render({ actions: [] })).not.toContain('message-bubble__actions');
  });

  it('renders configured actions as icon buttons', () => {
    const html = render({ actions: [{ id: 'speak', icon: Volume2, label: 'Escuchar', pressed: false }] });
    expect(html).toContain('message-bubble__actions');
    const button = html.match(/<button\b[^>]*>/)?.[0] ?? '';
    expect(button).toContain('aria-label="Escuchar"');
    expect(button).toContain('aria-pressed="false"');
    expect(button).toContain('icon-button--sm');
  });

  it('reflects the pressed/disabled state of an action', () => {
    const html = render({
      actions: [{ id: 'speak', icon: Volume2, label: 'Detener lectura', pressed: true, disabled: true }],
    });
    const button = html.match(/<button\b[^>]*>/)?.[0] ?? '';
    expect(button).toContain('aria-label="Detener lectura"');
    expect(button).toContain('aria-pressed="true"');
    expect(button).toContain('disabled=""');
  });
});
