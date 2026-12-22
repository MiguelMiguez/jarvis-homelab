import { Lock, MessageSquarePlus } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConversationList } from './ConversationList';
import type { ConversationListProps } from './types';

const noop = () => undefined;
const render = (props: Partial<ConversationListProps> = {}) =>
  renderToStaticMarkup(
    createElement(ConversationList, {
      ariaLabel: 'Conversaciones',
      items: [
        { id: '1', title: 'Uno', badge: { icon: Lock, label: 'Sensible' } },
        { id: '2', title: 'Dos' },
      ],
      onSelect: noop,
      ...props,
    }),
  );

describe('ConversationList', () => {
  it('renders the typed badge as icon + screen-reader label only where set', () => {
    const html = render();
    expect(html.match(/conversation-list__badge/g)).toHaveLength(1);
    expect(html).toContain('<span class="sr-only">Sensible</span>');
  });

  it('renders the primary action from configuration', () => {
    expect(render()).not.toContain('conversation-list__header');
    const html = render({ primaryAction: { label: 'Nueva conversación', icon: MessageSquarePlus, onClick: noop, disabled: true } });
    expect(html).toContain('conversation-list__header');
    expect(html).toContain('>Nueva conversación<');
    expect(html).toContain('button--full-width');
    expect(html).toContain('disabled=""');
  });
});
