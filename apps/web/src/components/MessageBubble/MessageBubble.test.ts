import { Volume2 } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NotificationProvider } from '../../context/NotificationProvider';
import { MessageBubble } from './MessageBubble';
import type { MessageBubbleProps } from './types';

const BASE: MessageBubbleProps = { sender: 'assistant', author: 'JARVIS', content: 'Hola' };

const render = (props: Partial<MessageBubbleProps> = {}) =>
  renderToStaticMarkup(createElement(MessageBubble, { ...BASE, ...props }));

/** Markdown code blocks use the clipboard hook, which needs the notification context. */
const renderWithNotifications = (props: Partial<MessageBubbleProps> = {}) =>
  renderToStaticMarkup(createElement(NotificationProvider, null, createElement(MessageBubble, { ...BASE, ...props })));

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

  it('keeps markdown syntax literal in plain format (default)', () => {
    const html = render({ content: '**hola** `x`' });
    expect(html).toContain('<div class="message-bubble__content">**hola** `x`</div>');
  });

  it('renders markdown format as rich content with copyable code blocks', () => {
    const html = renderWithNotifications({ content: 'Corré:\n```bash\nls -la\n```', format: 'markdown' });
    expect(html).toContain('message-bubble__content--markdown');
    expect(html).toContain('<code class="code-block__code">ls -la</code>');
    expect(html).toContain('aria-label="Copiar código"');
    expect(html).not.toContain('```');
  });

  it('places the streaming caret at the end of the last markdown block', () => {
    const html = renderWithNotifications({ content: 'Hola **mundo**', format: 'markdown', status: 'streaming' });
    expect(html).toContain('<strong class="markdown-content__strong">mundo</strong><span class="message-bubble__caret"');
  });

  it('shows the streaming caret even before any markdown content arrives', () => {
    const html = renderWithNotifications({ content: '', format: 'markdown', status: 'streaming' });
    expect(html).toContain('message-bubble__caret');
  });

  it('renders beforeContent slot and shows statusText while streaming empty content without beforeContent', () => {
    const withBefore = render({ beforeContent: createElement('div', { className: 'inspector-stub' }, 'Trace'), content: 'Ok' });
    expect(withBefore).toContain('inspector-stub');
    const streamingEmpty = render({ content: '', status: 'streaming', statusText: 'Ejecutando herramienta…' });
    expect(streamingEmpty).toContain('Ejecutando herramienta…');
  });
});
