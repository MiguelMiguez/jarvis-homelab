import { Mic } from 'lucide-react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Composer } from './Composer';
import type { ComposerProps } from './types';

const noop = () => undefined;
const render = (props: Partial<ComposerProps> = {}) =>
  renderToStaticMarkup(createElement(Composer, { label: 'Mensaje', value: '', onChange: noop, onSubmit: noop, ...props }));

describe('Composer', () => {
  it('renders no leading area or settings by default', () => {
    const html = render();
    expect(html).not.toContain('composer__leading');
    expect(html).not.toContain('composer__footer');
  });

  it('renders leading actions from configuration', () => {
    const html = render({ leadingActions: [{ id: 'mic', icon: Mic, label: 'Grabar', onClick: noop }] });
    expect(html).toContain('composer__leading');
    expect(html).toContain('aria-label="Grabar"');
  });

  it('renders settings fields and a collapsed toggle with summary', () => {
    const html = render({
      settings: {
        toggleLabel: 'Opciones',
        summary: 'ollama · qwen',
        fields: [
          {
            kind: 'segmented',
            id: 'sens',
            label: 'Sensibilidad',
            value: 'a',
            options: [
              { value: 'a', label: 'Estándar' },
              { value: 'b', label: 'Sensible' },
            ],
            onChange: noop,
          },
          {
            kind: 'select',
            id: 'model',
            label: 'Modelo',
            hint: 'Cargando modelos…',
            value: 'x',
            disabled: true,
            options: [{ value: 'x', label: 'Modelo X' }],
            onChange: noop,
          },
        ],
      },
    });
    expect(html).toContain('composer__settings-toggle');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('<span class="sr-only">Opciones: </span>ollama · qwen');
    expect(html).toContain('class="composer__settings"');
    expect(html).toContain('Sensibilidad');
    expect(html).toContain('>Estándar<');
    expect(html).toContain('>Modelo<');
    expect(html).toContain('Cargando modelos…');
    const select = html.match(/<select\b[^>]*name="model"[^>]*>/)?.[0] ?? '';
    expect(select).toContain('disabled=""');
  });
});
