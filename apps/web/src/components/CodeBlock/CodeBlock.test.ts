import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NotificationProvider } from '../../context/NotificationProvider';
import { CodeBlock } from './CodeBlock';
import type { CodeBlockProps } from './types';

const render = (props: Partial<CodeBlockProps> = {}) =>
  renderToStaticMarkup(
    createElement(NotificationProvider, null, createElement(CodeBlock, { code: 'echo "hola"', language: 'bash', ...props })),
  );

describe('CodeBlock', () => {
  it('renders the language label, the code and a copy button', () => {
    const html = render();
    expect(html).toContain('<span class="code-block__language">bash</span>');
    expect(html).toContain('<code class="code-block__code">echo &quot;hola&quot;</code>');
    const button = html.match(/<button\b[^>]*>/)?.[0] ?? '';
    expect(button).toContain('aria-label="Copiar código"');
    expect(button).toContain('type="button"');
  });

  it('exposes an aria-live status region for the copy feedback', () => {
    expect(render()).toContain('<output class="code-block__feedback" aria-live="polite"></output>');
  });

  it('falls back to a generic label and escapes markup in the code', () => {
    const html = render({ language: null, code: '<script>alert(1)</script>' });
    expect(html).toContain('<span class="code-block__language">código</span>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('renders trailing content (streaming caret) inside the code element', () => {
    const html = render({ code: 'ls', trailing: createElement('span', { className: 'caret' }) });
    expect(html).toContain('ls<span class="caret"></span></code>');
  });

  it('shows no warning nor markers for clean code', () => {
    const html = render({ code: 'echo "ñandú"\n\tls' });
    expect(html).not.toContain('code-block__warning');
    expect(html).not.toContain('revealed-text__marker');
    expect(html).not.toContain('code-block--flagged');
  });

  it('warns and reveals invisible/bidi characters as visible markers', () => {
    const html = render({ code: 'rm -rf ./tmp\u202E\u2066 && echo ok\u2069\u200B' });
    expect(html).toContain('code-block--flagged');
    expect(html).toContain('<p class="code-block__warning" role="note" title="Detectados: U+202E, U+2066, U+2069, U+200B');
    expect(html).toContain('Se eliminaron 4 caracteres invisibles de este código');
    expect(html).toContain('<span class="sr-only"> Detectados: U+202E');
    expect(html).toContain(
      '<span class="revealed-text__marker revealed-text__marker--bidi" title="Carácter invisible U+202E (control bidireccional)">U+202E</span>',
    );
    expect(html).toContain('revealed-text__marker--zero-width" title="Carácter invisible U+200B (carácter de ancho cero)">U+200B</span>');
    // The raw characters never reach the DOM, so they cannot reorder or hide anything.
    expect(html).not.toMatch(/[\u202E\u2066\u2069\u200B]/);
  });

  it('displayed text without markers equals the sanitized code', () => {
    const html = render({ code: 'a\u200Bb\u00ADc' });
    const code = html.match(/<code class="code-block__code">(.*?)<\/code>/)?.[1] ?? '';
    expect(code.replace(/<span class="revealed-text__marker[^"]*"[^>]*>[^<]*<\/span>/g, '')).toBe('abc');
    expect(html).toContain('Se eliminaron 2 caracteres invisibles');
  });

  it('uses singular wording and accepts custom warning formatters', () => {
    expect(render({ code: 'a\uFEFF' })).toContain('Se eliminó 1 carácter invisible de este código');
    const html = render({
      code: 'a\uFEFF',
      formatInvisibleCharsWarning: ({ count }) => `Ojo: ${count}`,
      formatInvisibleCharsDetail: ({ codePoints }) => codePoints.join('|'),
    });
    expect(html).toContain('title="U+FEFF"');
    expect(html).toContain('Ojo: 1');
  });
});
