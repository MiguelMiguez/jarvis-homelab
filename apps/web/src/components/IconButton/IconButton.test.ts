import { Mic } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IconButton } from './IconButton';
import type { IconButtonProps } from './types';

const render = (props: Partial<IconButtonProps> = {}) =>
  renderToStaticMarkup(createElement(IconButton, { icon: Mic, label: 'Grabar', ...props }));

describe('IconButton', () => {
  it('renders the icon with label and tooltip', () => {
    const html = render();
    expect(html).toContain('aria-label="Grabar"');
    expect(html).toContain('title="Grabar"');
    expect(html).toContain('icon-button__icon');
    expect(html).not.toContain('aria-busy');
  });

  it('loading shows a spinner, disables and sets aria-busy', () => {
    const html = render({ loading: true });
    expect(html).toContain('icon-button__spinner');
    expect(html).not.toContain('icon-button__icon');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');
  });

  it('softDisabled keeps it focusable with aria-disabled', () => {
    const html = render({ softDisabled: true });
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain('disabled=""');
  });
});
