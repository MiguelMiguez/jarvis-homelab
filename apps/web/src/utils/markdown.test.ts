import { describe, expect, it } from 'vitest';
import type { MarkdownInline, MessageBlock } from '../interfaces';
import { markdownToPlainText, parseInline, parseMessageMarkdown, toSafeHref } from './markdown';

const text = (value: string): MarkdownInline => ({ type: 'text', text: value });

describe('parseMessageMarkdown', () => {
  it('returns no blocks for empty input', () => {
    expect(parseMessageMarkdown('')).toEqual([]);
    expect(parseMessageMarkdown('\n  \n')).toEqual([]);
  });

  it('parses an indented bash fence inside a numbered list item (CRLF input)', () => {
    const src = [
      'Seguí estos pasos:',
      '',
      '1. **Actualizá** los paquetes:',
      '   ```bash',
      '   sudo apt update',
      '     && sudo apt upgrade -y',
      '   ```',
      '2. Reiniciá con `sudo reboot`.',
    ].join('\r\n');

    const blocks = parseMessageMarkdown(src);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({ type: 'paragraph', children: [text('Seguí estos pasos:')] });

    const list = blocks[1];
    expect(list?.type).toBe('list');
    if (list?.type !== 'list') return;
    expect(list.ordered).toBe(true);
    expect(list.start).toBe(1);
    expect(list.items).toHaveLength(2);
    expect(list.items[0]?.blocks).toEqual<MessageBlock[]>([
      {
        type: 'paragraph',
        children: [{ type: 'strong', children: [text('Actualizá')] }, text(' los paquetes:')],
      },
      { type: 'code', language: 'bash', code: 'sudo apt update\n  && sudo apt upgrade -y', closed: true },
    ]);
    expect(list.items[1]?.blocks).toEqual<MessageBlock[]>([
      {
        type: 'paragraph',
        children: [text('Reiniciá con '), { type: 'inlineCode', code: 'sudo reboot' }, text('.')],
      },
    ]);
  });

  it('handles fences indented deeper than the list content and blank lines between items', () => {
    const src = '1. Paso uno\n\n    ```sh\n    ls -la\n    ```\n\n2. Paso dos';
    const [list] = parseMessageMarkdown(src);
    if (list?.type !== 'list') throw new Error('expected list');
    expect(list.items).toHaveLength(2);
    expect(list.items[0]?.blocks[1]).toEqual({ type: 'code', language: 'sh', code: 'ls -la', closed: true });
  });

  it('keeps an ordered list start number after a top-level fence breaks the list', () => {
    const blocks = parseMessageMarkdown('1. Uno\n```\nx\n```\n3. Tres');
    expect(blocks.map((block) => block.type)).toEqual(['list', 'code', 'list']);
    const last = blocks[2];
    expect(last?.type === 'list' && last.start).toBe(3);
  });

  it('treats an unclosed fence (streaming) as code until the end', () => {
    const blocks = parseMessageMarkdown('Mirá:\n```python\nprint("hola")\n# **no es negrita**\n``');
    expect(blocks[1]).toEqual({
      type: 'code',
      language: 'python',
      code: 'print("hola")\n# **no es negrita**',
      closed: false,
    });
  });

  it('keeps markup inside code fences verbatim', () => {
    const [block] = parseMessageMarkdown('~~~\n<script>alert(1)</script>\n~~~');
    expect(block).toEqual({ type: 'code', language: null, code: '<script>alert(1)</script>', closed: true });
  });

  it('parses headings, nested unordered lists, blockquotes and thematic breaks', () => {
    const blocks = parseMessageMarkdown('## Título ##\n- a\n  - b\n* * *\n> cita\n> sigue');
    expect(blocks[0]).toEqual({ type: 'heading', level: 2, children: [text('Título')] });
    const list = blocks[1];
    if (list?.type !== 'list') throw new Error('expected list');
    expect(list.ordered).toBe(false);
    expect(list.start).toBeNull();
    expect(list.items[0]?.blocks[1]?.type).toBe('list');
    expect(blocks[2]).toEqual({ type: 'thematicBreak' });
    expect(blocks[3]).toEqual({
      type: 'blockquote',
      blocks: [{ type: 'paragraph', children: [text('cita'), { type: 'lineBreak' }, text('sigue')] }],
    });
  });

  it('keeps raw HTML as plain text', () => {
    expect(parseMessageMarkdown('<script>alert("x")</script>')).toEqual([
      { type: 'paragraph', children: [text('<script>alert("x")</script>')] },
    ]);
  });
});

describe('parseInline', () => {
  it('parses inline code and bold together', () => {
    expect(parseInline('Usá **`docker ps`** para *listar*')).toEqual([
      text('Usá '),
      { type: 'strong', children: [{ type: 'inlineCode', code: 'docker ps' }] },
      text(' para '),
      { type: 'emphasis', children: [text('listar')] },
    ]);
  });

  it('does not treat code-span contents or intraword underscores as emphasis', () => {
    expect(parseInline('`**x**` y snake_case_name')).toEqual([
      { type: 'inlineCode', code: '**x**' },
      text(' y snake_case_name'),
    ]);
    expect(parseInline('2 * 3 * 4')).toEqual([text('2 * 3 * 4')]);
  });

  it('renders safe links and downgrades unsafe ones to text', () => {
    expect(parseInline('[docs](https://example.com/a)')).toEqual([
      { type: 'link', href: 'https://example.com/a', children: [text('docs')] },
    ]);
    expect(parseInline('[clic](javascript:alert(1)) fin')).toEqual([text('clic fin')]);
    expect(parseInline('[img](data:text/html,hi)')).toEqual([text('img')]);
  });

  it('autolinks bare URLs without trailing punctuation', () => {
    expect(parseInline('Ver https://example.com/x.')).toEqual([
      text('Ver '),
      { type: 'link', href: 'https://example.com/x', children: [text('https://example.com/x')] },
      text('.'),
    ]);
  });

  it('honours backslash escapes and leaves unmatched delimiters literal', () => {
    expect(parseInline('\\*no\\* y **abierto')).toEqual([text('*no* y **abierto')]);
  });
});

describe('adversarial input (untrusted LLM output)', () => {
  const SIZE = 100_000;
  // Each of these was quadratic (seconds per render at 20 KB, re-run on every streamed delta).
  it.each([
    ['unclosed emphasis openers', '*a '.repeat(SIZE / 3)],
    ['unclosed underscore openers', '_a '.repeat(SIZE / 3)],
    ['unclosed brackets', '['.repeat(SIZE)],
    ['unclosed link destinations', '[a]('.repeat(SIZE / 4)],
    ['heading with a long space run', `# a${' '.repeat(SIZE)}b`],
    ['heading with many closing-hash candidates', `# a${' #'.repeat(SIZE / 2)}b`],
  ])('parses %s in linear time', (_name, src) => {
    const started = performance.now();
    parseMessageMarkdown(src);
    markdownToPlainText(src);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('still strips heading closing sequences and keeps nested links/emphasis', () => {
    expect(parseMessageMarkdown('# Título #  ')).toEqual([{ type: 'heading', level: 1, children: [text('Título')] }]);
    expect(parseMessageMarkdown('# C#')).toEqual([{ type: 'heading', level: 1, children: [text('C#')] }]);
    expect(parseMessageMarkdown('## ##')).toEqual([{ type: 'heading', level: 2, children: [] }]);
    expect(parseInline('[[a] *b* [c](https://x.y)')).toEqual([
      text('[[a] '),
      { type: 'emphasis', children: [text('b')] },
      text(' '),
      { type: 'link', href: 'https://x.y', children: [text('c')] },
    ]);
  });
});
describe('toSafeHref', () => {
  it.each([
    ['https://a.b', 'https://a.b'],
    ['http://a.b/c?d=1', 'http://a.b/c?d=1'],
    ['mailto:yo@example.com', 'mailto:yo@example.com'],
    ['javascript:alert(1)', null],
    ['JAVASCRIPT:alert(1)', null],
    ['java\tscript:alert(1)', null],
    ['/relativo', null],
    ['vbscript:x', null],
  ])('%s → %s', (input, expected) => {
    expect(toSafeHref(input)).toBe(expected);
  });
});

describe('markdownToPlainText', () => {
  it('strips markdown syntax for read-aloud', () => {
    const src = '## Pasos\n\n1. **Instalá** `curl`:\n   ```bash\n   apt install curl\n   ```\n2. Ver [docs](https://x.y).';
    const plain = markdownToPlainText(src);
    expect(plain).toBe('Pasos\n\n1. Instalá curl:\n\napt install curl\n2. Ver docs.');
    expect(plain).not.toMatch(/[`*#]|https?:/);
  });
});
