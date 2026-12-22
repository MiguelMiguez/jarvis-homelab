import { Lock, ShieldAlert } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PageHeader } from './PageHeader';
import type { PageHeaderProps } from './types';

const noop = () => undefined;
const render = (props: Partial<PageHeaderProps> = {}) =>
  renderToStaticMarkup(createElement(PageHeader, { title: 'Título', ...props }));

describe('PageHeader', () => {
  it('defaults to the page size with an h1 and no actions container', () => {
    const html = render();
    expect(html).toContain('page-header page-header--page');
    expect(html).toContain('<h1 class="page-header__title">Título</h1>');
    expect(html).not.toContain('page-header__actions');
    expect(html).not.toContain('<button');
  });

  it('renders typed badges', () => {
    const html = render({
      badges: [
        { id: 'a', label: 'Sensible', variant: 'warning', icon: Lock, size: 'sm' },
        { id: 'b', label: 'Procesando…', variant: 'info', dot: true },
      ],
    });
    expect(html).toContain('page-header__badges');
    expect(html).toContain('status-badge--warning');
    expect(html).toContain('>Sensible<');
    expect(html).toContain('status-badge__dot');
  });

  it('renders a compact-only back button in compact size', () => {
    const html = render({ size: 'compact', back: { label: 'Volver', onClick: noop, compactOnly: true } });
    expect(html).toContain('page-header--compact');
    const back = html.match(/<button\b[^>]*aria-label="Volver"[^>]*>/)?.[0] ?? '';
    expect(back).toContain('page-header__back--compact');
  });

  it('collapsible actions render a labelled button plus an icon-only twin', () => {
    const html = render({
      size: 'compact',
      actionItems: [{ id: 'mark', label: 'Marcar', icon: ShieldAlert, collapsible: true, disabled: true, onClick: noop }],
    });
    expect(html).toContain('page-header__action--wide');
    expect(html).toContain('>Marcar<');
    const compact = html.match(/<button\b[^>]*aria-label="Marcar"[^>]*>/)?.[0] ?? '';
    expect(compact).toContain('page-header__action--compact');
    expect(compact).toContain('disabled=""');
  });

  it('non-collapsible actions render only the labelled button', () => {
    const html = render({ actionItems: [{ id: 'x', label: 'Acción', onClick: noop }] });
    expect(html).toContain('>Acción<');
    expect(html).not.toContain('page-header__action--compact');
    expect(html).not.toContain('page-header__action--wide');
  });
});
