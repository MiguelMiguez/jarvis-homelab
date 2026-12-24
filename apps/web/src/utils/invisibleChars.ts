import type { InvisibleCharKind, InvisibleCharsReport, TextSegment } from '../interfaces';

/**
 * Single character class (no alternation/quantifiers -> linear time, no backtracking):
 * - C0 controls except \t (U+0009) and \n (U+000A), DEL and C1 controls
 * - soft hyphen, Arabic letter mark, Mongolian vowel separator
 * - zero-width space/joiners, LRM/RLM, bidi embeddings/overrides/isolates
 * - word joiner & invisible operators, deprecated format chars, BOM/ZWNBSP
 * - interlinear annotation controls, Unicode tag characters (ASCII smuggling)
 *
 * Always used through `replace`/`matchAll`, which reset/clone `lastIndex`, so the shared global
 * regex is safe to reuse.
 */
// oxlint-disable-next-line no-control-regex -- matching control characters is the whole point.
const INVISIBLE_CHARS_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB\u{E0001}\u{E0020}-\u{E007F}]/gu;

/** Spanish names for each kind (tooltips / screen-reader descriptions). */
export const INVISIBLE_CHAR_KIND_LABEL: Record<InvisibleCharKind, string> = {
  bidi: 'control bidireccional',
  'zero-width': 'carácter de ancho cero',
  'soft-hyphen': 'guion suave',
  control: 'carácter de control',
  format: 'carácter de formato invisible',
  tag: 'etiqueta Unicode',
};

export function classifyInvisibleChar(codePoint: number): InvisibleCharKind {
  if (
    codePoint === 0x061c ||
    codePoint === 0x200e ||
    codePoint === 0x200f ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2066 && codePoint <= 0x2069)
  ) {
    return 'bidi';
  }
  if (
    codePoint === 0x180e ||
    codePoint === 0xfeff ||
    (codePoint >= 0x200b && codePoint <= 0x200d) ||
    (codePoint >= 0x2060 && codePoint <= 0x2064)
  ) {
    return 'zero-width';
  }
  if (codePoint === 0x00ad) return 'soft-hyphen';
  if (codePoint >= 0xe0000) return 'tag';
  if (codePoint <= 0x001f || (codePoint >= 0x007f && codePoint <= 0x009f)) return 'control';
  return 'format';
}

/** `0x202e` -> `U+202E`. */
export function formatCodePoint(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Counts invisible/bidi characters and lists their distinct kinds and code points. */
export function findInvisibleChars(text: string): InvisibleCharsReport {
  const kinds = new Set<InvisibleCharKind>();
  const codePoints = new Set<string>();
  let count = 0;
  for (const match of text.matchAll(INVISIBLE_CHARS_RE)) {
    const codePoint = match[0].codePointAt(0) ?? 0;
    count += 1;
    kinds.add(classifyInvisibleChar(codePoint));
    codePoints.add(formatCodePoint(codePoint));
  }
  return { count, kinds: [...kinds], codePoints: [...codePoints] };
}

/** Removes every invisible/bidi character (tabs and newlines are kept). */
export function stripInvisibleChars(text: string): string {
  return text.replace(INVISIBLE_CHARS_RE, '');
}

/**
 * Splits text into visible runs and invisible-character markers. Joining the `text` segments
 * yields exactly `stripInvisibleChars(text)`.
 */
export function segmentInvisibleChars(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INVISIBLE_CHARS_RE)) {
    const index = match.index;
    if (index > cursor) segments.push({ type: 'text', text: text.slice(cursor, index) });
    const codePoint = match[0].codePointAt(0) ?? 0;
    segments.push({
      type: 'invisible',
      codePoint,
      label: formatCodePoint(codePoint),
      kind: classifyInvisibleChar(codePoint),
    });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) segments.push({ type: 'text', text: text.slice(cursor) });
  return segments;
}
