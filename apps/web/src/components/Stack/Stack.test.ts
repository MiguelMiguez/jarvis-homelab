import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Stack } from './Stack';
import type { StackProps } from './types';

describe('Stack', () => {
  it('renders a div with the default gap', () => {
    const html = renderToStaticMarkup(createElement(Stack, null, 'content'));
    expect(html).toBe('<div class="stack stack--gap-md">content</div>');
  });

  it('supports section root, gap token, label and extra class', () => {
    const props: StackProps = { as: 'section', gap: 'lg', ariaLabel: 'Página', className: 'extra', children: 'content' };
    const html = renderToStaticMarkup(createElement(Stack, props));
    expect(html).toBe('<section class="stack stack--gap-lg extra" aria-label="Página">content</section>');
  });
});
