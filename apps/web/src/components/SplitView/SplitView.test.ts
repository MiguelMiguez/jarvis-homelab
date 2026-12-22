import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SplitView } from './SplitView';
import type { SplitViewProps } from './types';

const render = (props: Partial<SplitViewProps> = {}) =>
  renderToStaticMarkup(
    createElement(SplitView, { ariaLabel: 'Panel', mode: 'master', sidebar: 'lista', content: 'detalle', ...props }),
  );

describe('SplitView', () => {
  it('renders a labelled section with the mode modifier and slots in order', () => {
    const html = render({ header: 'cabecera', footer: 'pie' });
    expect(html).toMatch(/^<section class="split-view split-view--master" aria-label="Panel">/);
    expect(html).toContain('<aside class="split-view__sidebar">lista</aside>');
    const order = ['split-view__header">cabecera', 'split-view__content">detalle', 'split-view__footer">pie'].map((s) =>
      html.indexOf(s),
    );
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('omits optional slots and applies the detail mode', () => {
    const html = render({ mode: 'detail' });
    expect(html).toContain('split-view--detail');
    expect(html).not.toContain('split-view__header');
    expect(html).not.toContain('split-view__footer');
  });
});
