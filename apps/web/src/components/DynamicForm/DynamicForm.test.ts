import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DynamicForm } from './DynamicForm';
import type { DynamicFormField, DynamicFormProps } from './types';

const noop = () => undefined;

const FIELDS: DynamicFormField[] = [
  { kind: 'input', id: 'name', label: 'Nombre', value: 'Ada', maxLength: 64, required: true, onChange: noop },
  { kind: 'textarea', id: 'notes', label: 'Notas', value: '', rows: 3, width: 'full', maxLength: 4000, onChange: noop },
  {
    kind: 'select',
    id: 'kind',
    label: 'Tipo',
    value: 'b',
    width: 'sm',
    options: [
      { value: 'a', label: 'Opción A' },
      { value: 'b', label: 'Opción B' },
    ],
    onChange: noop,
  },
  { kind: 'input', id: 'due', label: 'Fecha', type: 'datetime-local', value: '', width: 'md', error: 'Requerida', onChange: noop },
];

const render = (props: Partial<DynamicFormProps> = {}) =>
  renderToStaticMarkup(
    createElement(DynamicForm, {
      ariaLabel: 'Formulario',
      fields: FIELDS,
      submit: { label: 'Guardar' },
      onSubmit: noop,
      ...props,
    }),
  );

/** Opening tag of the `<tag>` whose name attribute is `name` (attribute order agnostic). */
const openingTag = (html: string, tag: string, name: string): string =>
  html.match(new RegExp(`<${tag}\\b[^>]*\\bname="${name}"[^>]*>`))?.[0] ?? '';

describe('DynamicForm', () => {
  it('renders one labelled control per field with its configuration', () => {
    const html = render();
    expect(html).toContain('aria-label="Formulario"');
    expect(html).toContain('>Nombre<');

    const name = openingTag(html, 'input', 'name');
    expect(name).toContain('maxLength="64"');
    expect(name).toContain('value="Ada"');
    expect(name).toContain('required=""');

    const notes = openingTag(html, 'textarea', 'notes');
    expect(notes).toContain('rows="3"');
    expect(notes).toContain('maxLength="4000"');

    expect(openingTag(html, 'select', 'kind')).not.toBe('');
    expect(html).toContain('<option value="b" selected="">Opción B</option>');
    expect(openingTag(html, 'input', 'due')).toContain('type="datetime-local"');
  });

  it('applies layout and width modifiers', () => {
    expect(render()).toContain('dynamic-form dynamic-form--stacked');
    const html = render({ layout: 'inline' });
    expect(html).toContain('dynamic-form dynamic-form--inline');
    expect(html).toContain('dynamic-form__field--fill');
    expect(html).toContain('dynamic-form__field--full');
    expect(html).toContain('dynamic-form__field--sm');
    expect(html).toContain('dynamic-form__field--md');
  });

  it('shows field errors and marks the control invalid', () => {
    const html = render();
    expect(html).toContain('Requerida');
    expect(openingTag(html, 'input', 'due')).toContain('aria-invalid="true"');
    expect(openingTag(html, 'input', 'name')).not.toContain('aria-invalid');
  });

  it('renders the submit button from props, disabled when requested', () => {
    const enabled = render().match(/<button\b[^>]*>/)?.[0] ?? '';
    expect(enabled).toContain('type="submit"');
    expect(enabled).not.toContain('disabled');
    expect(render()).toContain('>Guardar<');

    const disabled = render({ submit: { label: 'Guardar', disabled: true } }).match(/<button\b[^>]*>/)?.[0] ?? '';
    expect(disabled).toContain('disabled=""');
  });
});
