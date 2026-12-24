import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NotificationProvider } from '../../context/NotificationProvider';
import { parseMessageMarkdown } from '../../utils/markdown';
import { MarkdownContent } from './MarkdownContent';

const render = (markdown: string) =>
  renderToStaticMarkup(
    createElement(NotificationProvider, null, createElement(MarkdownContent, { blocks: parseMessageMarkdown(markdown) })),
  );

describe('MarkdownContent', () => {
  it('renders lists with nested code blocks as elements', () => {
    const html = render('3. Corré:\n   ```bash\n   uptime\n   ```');
    expect(html).toContain('<ol class="markdown-content__list markdown-content__list--ordered" start="3">');
    expect(html).toContain('<li class="markdown-content__item">');
    expect(html).toContain('class="code-block markdown-content__code-block"');
    expect(html).toContain('uptime</code>');
    expect(html).not.toContain('```');
  });

  it('renders strong, inline code and safe links (new tab, noopener)', () => {
    const html = render('**ojo** con `rm -rf` y [docs](https://example.com)');
    expect(html).toContain('<strong class="markdown-content__strong">ojo</strong>');
    expect(html).toContain('<code class="markdown-content__code">rm -rf</code>');
    expect(html).toContain(
      '<a class="markdown-content__link" href="https://example.com" target="_blank" rel="noopener noreferrer">docs</a>',
    );
  });

  it('reveals invisible characters in inline code and code blocks as markers', () => {
    const html = render('Usá `rm\u202E -rf` y:\n\n```bash\nls\u200B\n```');
    expect(html).toContain(
      '<code class="markdown-content__code">rm<span class="revealed-text__marker revealed-text__marker--bidi" title="Carácter invisible U+202E (control bidireccional)">U+202E</span> -rf</code>',
    );
    expect(html).toContain('Se eliminó 1 carácter invisible de este código');
    expect(html).not.toMatch(/[\u202E\u200B]/);
  });

  it('never emits unsafe links or raw HTML', () => {
    const html = render('[x](javascript:alert(1)) <script>alert(2)</script> <img src=x onerror=alert(3)>');
    expect(html).not.toContain('<a');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
  });

  it('shifts heading levels below the page outline', () => {
    expect(render('# Hola')).toContain('<h3 class="markdown-content__heading markdown-content__heading--1">Hola</h3>');
  });
});
