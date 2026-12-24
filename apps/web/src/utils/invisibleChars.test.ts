import { describe, expect, it } from 'vitest';
import { findInvisibleChars, formatCodePoint, segmentInvisibleChars, stripInvisibleChars } from './invisibleChars';

// Escapes only: this file must not contain literal invisible characters itself.
const TROJAN = 'rm -rf ./tmp\u202E\u2066 && echo ok\u2069\u2066';

describe('findInvisibleChars', () => {
  it('reports nothing for plain code, keeping tabs and newlines', () => {
    expect(findInvisibleChars('if (x) {\n\treturn "ñandú";\n}')).toEqual({ count: 0, kinds: [], codePoints: [] });
  });

  it('counts every occurrence and lists distinct kinds and code points in order', () => {
    expect(findInvisibleChars(`a\u200Bb\u200Bc\u00ADd${TROJAN}`)).toEqual({
      count: 7,
      kinds: ['zero-width', 'soft-hyphen', 'bidi'],
      codePoints: ['U+200B', 'U+00AD', 'U+202E', 'U+2066', 'U+2069'],
    });
  });

  it('detects every listed family', () => {
    const samples: Array<[string, string]> = [
      ['\u200C', 'zero-width'],
      ['\u200D', 'zero-width'],
      ['\u2060', 'zero-width'],
      ['\u2064', 'zero-width'],
      ['\uFEFF', 'zero-width'],
      ['\u202A', 'bidi'],
      ['\u200E', 'bidi'],
      ['\u200F', 'bidi'],
      ['\u061C', 'bidi'],
      ['\u2068', 'bidi'],
      ['\u0000', 'control'],
      ['\u001B', 'control'],
      ['\r', 'control'],
      ['\u007F', 'control'],
      ['\u0085', 'control'],
      ['\u{E0041}', 'tag'],
    ];
    for (const [char, kind] of samples) {
      expect(findInvisibleChars(`x${char}y`), formatCodePoint(char.codePointAt(0) ?? 0)).toMatchObject({
        count: 1,
        kinds: [kind],
      });
    }
  });

  it('ignores visible non-ASCII text and emoji', () => {
    expect(findInvisibleChars('¿Qué tal? → ✓ 🚀 مرحبا').count).toBe(0);
  });
});

describe('stripInvisibleChars', () => {
  it('removes hidden characters and keeps the visible command', () => {
    expect(stripInvisibleChars(TROJAN)).toBe('rm -rf ./tmp && echo ok');
    expect(stripInvisibleChars('a\tb\nc')).toBe('a\tb\nc');
  });

  it('removes astral tag characters as whole code points', () => {
    expect(stripInvisibleChars('ok\u{E0001}\u{E0068}\u{E0069}!')).toBe('ok!');
  });

  it('runs in linear time on large adversarial input', () => {
    const big = '\u200B'.repeat(200_000) + 'a'.repeat(200_000);
    const start = performance.now();
    expect(stripInvisibleChars(big)).toBe('a'.repeat(200_000));
    expect(findInvisibleChars(big).count).toBe(200_000);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('segmentInvisibleChars', () => {
  it('returns a single text segment for clean text and none for empty text', () => {
    expect(segmentInvisibleChars('ls -la')).toEqual([{ type: 'text', text: 'ls -la' }]);
    expect(segmentInvisibleChars('')).toEqual([]);
  });

  it('splits text and markers; visible text equals the stripped text', () => {
    const segments = segmentInvisibleChars('\u202Eab\u200B\u200Bc\u{E0041}');
    expect(segments).toEqual([
      { type: 'invisible', codePoint: 0x202e, label: 'U+202E', kind: 'bidi' },
      { type: 'text', text: 'ab' },
      { type: 'invisible', codePoint: 0x200b, label: 'U+200B', kind: 'zero-width' },
      { type: 'invisible', codePoint: 0x200b, label: 'U+200B', kind: 'zero-width' },
      { type: 'text', text: 'c' },
      { type: 'invisible', codePoint: 0xe0041, label: 'U+E0041', kind: 'tag' },
    ]);
    const visible = segments.map((segment) => (segment.type === 'text' ? segment.text : '')).join('');
    expect(visible).toBe(stripInvisibleChars('\u202Eab\u200B\u200Bc\u{E0041}'));
  });
});
