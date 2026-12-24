import type { MarkdownHeadingLevel, MarkdownInline, MarkdownListItem, MessageBlock } from '../interfaces';

/**
 * Small, dependency-free Markdown parser for chat replies (CommonMark subset tuned for LLM output).
 * It only produces a typed AST (see interfaces/markdown.interface.ts); it never builds HTML, so
 * raw `<script>` or tags in the text stay plain text and are escaped by React when rendered.
 *
 * Supported: paragraphs (single newlines kept as line breaks), ATX headings, ordered/unordered
 * (nested) lists whose items hold blocks, fenced code (``` / ~~~, also indented inside list items,
 * unclosed while streaming), blockquotes, thematic breaks, **strong**, *emphasis*, `code`,
 * [links](https://...) and bare http(s) URLs.
 */

const TAB_WIDTH = 4;
/** Guards against pathological nesting (`> > > > …`, `****…`). */
const MAX_BLOCK_DEPTH = 12;
const MAX_INLINE_DEPTH = 8;

const FENCE_OPEN = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
// No lazy/greedy `[ \t]` runs before `$`: those backtrack quadratically on long space runs (ReDoS).
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const BLOCKQUOTE = /^ {0,3}> ?(.*)$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const LANGUAGE = /^[\w#+.-]{1,32}$/;
const PARTIAL_CLOSING_FENCE = /^[ \t]*(`{1,2}|~{1,2})[ \t]*$/;
const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const BARE_URL = /https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]*_~]/y;
const ANGLE_AUTOLINK = /<((?:https?:\/\/|mailto:)[^\s<>]+)>/y;
const ALPHANUMERIC = /[\p{L}\p{N}]/u;
const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:']);

/* ------------------------------------------------------------------------------------------------
 * Line helpers
 * ---------------------------------------------------------------------------------------------- */

const isBlank = (line: string): boolean => line.trim() === '';

/** Visual width of the leading whitespace (tabs advance to the next multiple of TAB_WIDTH). */
function indentWidth(line: string): number {
  let width = 0;
  for (const char of line) {
    if (char === ' ') width += 1;
    else if (char === '\t') width += TAB_WIDTH - (width % TAB_WIDTH);
    else break;
  }
  return width;
}

/** Removes up to `columns` columns of leading whitespace. */
function stripIndent(line: string, columns: number): string {
  let width = 0;
  let index = 0;
  while (index < line.length && width < columns) {
    const char = line[index];
    if (char === ' ') width += 1;
    else if (char === '\t') width += TAB_WIDTH - (width % TAB_WIDTH);
    else break;
    index += 1;
  }
  return line.slice(index);
}

interface FenceOpen {
  indent: number;
  marker: string;
  info: string;
}

function matchFence(line: string): FenceOpen | null {
  const match = FENCE_OPEN.exec(line);
  if (!match) return null;
  const [, whitespace = '', marker = '', info = ''] = match;
  // A backtick fence's info string cannot contain backticks (```x``` is inline code).
  if (marker.startsWith('`') && info.includes('`')) return null;
  return { indent: indentWidth(whitespace), marker, info: info.trim() };
}

function isFenceClose(line: string, open: FenceOpen): boolean {
  const trimmed = line.trim();
  return (
    trimmed.length >= open.marker.length &&
    trimmed[0] === open.marker[0] &&
    /^(?:`+|~+)$/.test(trimmed)
  );
}

interface ListMarker {
  indent: number;
  ordered: boolean;
  start: number;
  /** Column where the item's content starts; continuation lines are dedented by it. */
  contentIndent: number;
  content: string;
}

function matchListItem(line: string): ListMarker | null {
  if (THEMATIC_BREAK.test(line)) return null;
  const match = LIST_ITEM.exec(line);
  if (!match) return null;
  const [, whitespace = '', marker = '', gap = '', content = ''] = match;
  const indent = indentWidth(whitespace);
  const ordered = /^\d/.test(marker);
  const gapWidth = indentWidth(gap);
  const contentOffset = content === '' || gapWidth > TAB_WIDTH ? 1 : gapWidth;
  return {
    indent,
    ordered,
    start: ordered ? Number.parseInt(marker, 10) : 1,
    contentIndent: indent + marker.length + contentOffset,
    content: content.trimStart(),
  };
}

/** Lines that start a block and therefore interrupt a paragraph. */
function startsBlock(line: string): boolean {
  return (
    matchFence(line) !== null ||
    HEADING.test(line) ||
    THEMATIC_BREAK.test(line) ||
    BLOCKQUOTE.test(line) ||
    matchListItem(line) !== null
  );
}

/* ------------------------------------------------------------------------------------------------
 * Block parser
 * ---------------------------------------------------------------------------------------------- */

interface Parsed<T> {
  node: T;
  next: number;
}

function parseFence(lines: readonly string[], start: number, open: FenceOpen): Parsed<MessageBlock> {
  const body: string[] = [];
  let index = start + 1;
  let closed = false;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    index += 1;
    if (isFenceClose(line, open)) {
      closed = true;
      break;
    }
    body.push(stripIndent(line, open.indent));
  }
  if (!closed) {
    // Streaming: drop a half-received closing fence ("`" / "``") and trailing empty lines.
    while (body.length > 0 && (isBlank(body[body.length - 1] ?? '') || PARTIAL_CLOSING_FENCE.test(body[body.length - 1] ?? ''))) {
      body.pop();
    }
  }
  const word = open.info.split(/\s+/)[0] ?? '';
  const language = LANGUAGE.test(word) ? word.toLowerCase() : null;
  return { node: { type: 'code', language, code: body.join('\n'), closed }, next: index };
}

function parseList(lines: readonly string[], start: number, first: ListMarker, depth: number): Parsed<MessageBlock> {
  const items: MarkdownListItem[] = [];
  let index = start;

  while (index < lines.length) {
    const marker = matchListItem(lines[index] ?? '');
    if (!marker || marker.ordered !== first.ordered) break;

    const itemLines: string[] = [marker.content];
    let fence = matchFence(marker.content);
    let previousIsText = fence === null && marker.content !== '';
    index += 1;

    while (index < lines.length) {
      const line = lines[index] ?? '';
      if (fence) {
        // Everything up to the closing fence belongs to the item, whatever its indentation.
        itemLines.push(stripIndent(line, marker.contentIndent));
        if (isFenceClose(line, fence)) fence = null;
        index += 1;
        continue;
      }
      if (isBlank(line)) {
        let lookahead = index + 1;
        while (lookahead < lines.length && isBlank(lines[lookahead] ?? '')) lookahead += 1;
        const nextLine = lines[lookahead];
        if (nextLine === undefined) {
          index = lookahead;
          break;
        }
        const nextIndent = indentWidth(nextLine);
        const nextMarker = matchListItem(nextLine);
        const continues =
          nextIndent >= marker.contentIndent || (nextIndent > marker.indent && nextMarker === null);
        if (!continues) break;
        for (let blank = index; blank < lookahead; blank += 1) itemLines.push('');
        index = lookahead;
        previousIsText = false;
        continue;
      }
      const indent = indentWidth(line);
      const sibling = matchListItem(line);
      if (sibling && indent < marker.contentIndent) break;
      if (indent >= marker.contentIndent || indent > marker.indent) {
        const stripped = stripIndent(line, marker.contentIndent);
        itemLines.push(stripped);
        fence = matchFence(stripped);
        previousIsText = fence === null && !startsBlock(stripped);
        index += 1;
        continue;
      }
      // Lazy continuation: unindented text right after the item's paragraph text.
      if (previousIsText && !startsBlock(line)) {
        itemLines.push(line.trim());
        index += 1;
        continue;
      }
      break;
    }

    items.push({ blocks: parseBlockLines(itemLines, depth + 1) });

    // Blank lines between items keep the list going if a sibling item follows.
    let lookahead = index;
    while (lookahead < lines.length && isBlank(lines[lookahead] ?? '')) lookahead += 1;
    const following = matchListItem(lines[lookahead] ?? '');
    if (!following || following.ordered !== first.ordered) break;
    index = lookahead;
  }

  return {
    node: { type: 'list', ordered: first.ordered, start: first.ordered ? first.start : null, items },
    next: index,
  };
}

function parseBlockquote(lines: readonly string[], start: number, depth: number): Parsed<MessageBlock> {
  const inner: string[] = [];
  let index = start;
  let previousIsText = false;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    const match = BLOCKQUOTE.exec(line);
    if (match) {
      const content = match[1] ?? '';
      inner.push(content);
      previousIsText = !isBlank(content) && !startsBlock(content);
    } else if (previousIsText && !isBlank(line) && !startsBlock(line)) {
      inner.push(line.trim());
    } else {
      break;
    }
    index += 1;
  }
  return { node: { type: 'blockquote', blocks: parseBlockLines(inner, depth + 1) }, next: index };
}

/** Drops trailing spaces/tabs in linear time (a `/[ \t]+$/` replace is quadratic on long runs). */
function trimEndSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end -= 1;
  return text.slice(0, end);
}

/** Removes an optional closing sequence (`## Title ##`): a `#` run at the start or after a space. */
function stripClosingHashes(text: string): string {
  const trimmed = trimEndSpaces(text);
  let end = trimmed.length;
  while (end > 0 && trimmed[end - 1] === '#') end -= 1;
  if (end === trimmed.length) return trimmed;
  if (end === 0) return '';
  const before = trimmed[end - 1];
  return before === ' ' || before === '\t' ? trimEndSpaces(trimmed.slice(0, end)) : trimmed;
}

function parseHeading(line: string): MessageBlock | null {
  const match = HEADING.exec(line);
  if (!match) return null;
  const level = (match[1] ?? '#').length as MarkdownHeadingLevel;
  return { type: 'heading', level, children: parseInline(stripClosingHashes(match[2] ?? '')) };
}

function parseBlockLines(lines: readonly string[], depth: number): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (isBlank(line)) {
      index += 1;
      continue;
    }

    if (depth < MAX_BLOCK_DEPTH) {
      const fence = matchFence(line);
      if (fence) {
        const parsed = parseFence(lines, index, fence);
        blocks.push(parsed.node);
        index = parsed.next;
        continue;
      }
      if (THEMATIC_BREAK.test(line)) {
        blocks.push({ type: 'thematicBreak' });
        index += 1;
        continue;
      }
      const heading = parseHeading(line);
      if (heading) {
        blocks.push(heading);
        index += 1;
        continue;
      }
      if (BLOCKQUOTE.test(line)) {
        const parsed = parseBlockquote(lines, index, depth);
        blocks.push(parsed.node);
        index = parsed.next;
        continue;
      }
      const marker = matchListItem(line);
      if (marker) {
        const parsed = parseList(lines, index, marker, depth);
        blocks.push(parsed.node);
        index = parsed.next;
        continue;
      }
    }

    const paragraph: string[] = [line.trim()];
    index += 1;
    while (index < lines.length) {
      const next = lines[index] ?? '';
      if (isBlank(next) || (depth < MAX_BLOCK_DEPTH && startsBlock(next))) break;
      paragraph.push(next.trim());
      index += 1;
    }
    blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) });
  }

  return blocks;
}

/** Parses a chat message into block nodes. Pure and safe to call on every streamed delta. */
export function parseMessageMarkdown(text: string): MessageBlock[] {
  if (!text) return [];
  return parseBlockLines(text.replace(/\r\n?/g, '\n').split('\n'), 0);
}

/* ------------------------------------------------------------------------------------------------
 * Inline parser
 * ---------------------------------------------------------------------------------------------- */

/** Returns the href if it is an absolute http(s)/mailto URL, otherwise null (rendered as text). */
export function toSafeHref(raw: string): string | null {
  const value = raw.trim();
  // Whitespace/control chars could hide a scheme ("java\tscript:"): reject outright.
  // oxlint-disable-next-line no-control-regex
  if (!value || /[\s\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    return SAFE_PROTOCOLS.has(new URL(value).protocol) ? value : null;
  } catch {
    return null;
  }
}

function runLength(src: string, start: number, char: string): number {
  let end = start;
  while (src[end] === char) end += 1;
  return end - start;
}

/** Index of the next backtick run of exactly `length`, or -1. */
function findBacktickRun(src: string, from: number, length: number): number {
  let index = src.indexOf('`', from);
  while (index !== -1) {
    const run = runLength(src, index, '`');
    if (run === length) return index;
    index = src.indexOf('`', index + run);
  }
  return -1;
}

/** End index (exclusive) of the code span starting at `start`, or -1 if it does not close. */
function codeSpanEnd(src: string, start: number): number {
  const run = runLength(src, start, '`');
  const close = findBacktickRun(src, start + run, run);
  return close === -1 ? -1 : close + run;
}

function normalizeCodeSpan(code: string): string {
  const flat = code.replace(/\n/g, ' ');
  return flat.length > 2 && flat.startsWith(' ') && flat.endsWith(' ') && flat.trim() !== ''
    ? flat.slice(1, -1)
    : flat;
}

const isWhitespace = (char: string | undefined): boolean => char === undefined || /\s/.test(char);
const isAlphanumeric = (char: string | undefined): boolean => char !== undefined && ALPHANUMERIC.test(char);

interface EmphasisMatch {
  delimiter: string;
  inner: string;
  end: number;
}

/**
 * Per-`parseInline` memo of scan positions already proven not to lead to a closer, keyed by
 * delimiter (`*`, `**`, `_`…). The scan is a deterministic walk, so a later opener of the same
 * delimiter that reaches one of those positions cannot match either (it only has stricter edge
 * rules). Keeps adversarial input such as `*a *a *a …` linear instead of quadratic.
 */
type EmphasisMemo = Map<string, Set<number>>;

/** Finds a closing delimiter for `*` / `_` runs (skipping code spans and escapes). */
function matchEmphasis(src: string, start: number, memo: EmphasisMemo): EmphasisMatch | null {
  const char = src[start] ?? '';
  const run = runLength(src, start, char);
  const length = Math.min(run, 3);
  const delimiter = char.repeat(length);
  const contentStart = start + length;
  if (isWhitespace(src[contentStart])) return null;
  if (char === '_' && isAlphanumeric(src[start - 1])) return null;

  let dead = memo.get(delimiter);
  if (!dead) {
    dead = new Set();
    memo.set(delimiter, dead);
  }
  const visited: number[] = [];
  let index = contentStart;
  while (index < src.length) {
    if (dead.has(index)) break;
    visited.push(index);
    const current = src[index];
    if (current === '\\') {
      index += 2;
      continue;
    }
    if (current === '`') {
      const end = codeSpanEnd(src, index);
      index = end === -1 ? index + runLength(src, index, '`') : end;
      continue;
    }
    if (current === char) {
      const closingRun = runLength(src, index, char);
      const fits = length === 1 ? closingRun === 1 : closingRun >= length;
      const validEdge =
        index > contentStart &&
        !isWhitespace(src[index - 1]) &&
        (char !== '_' || !isAlphanumeric(src[index + closingRun]));
      if (fits && validEdge) {
        // For "**a***", close at the last `length` chars of the run.
        const closeAt = index + closingRun - length;
        return { delimiter, inner: src.slice(contentStart, closeAt), end: closeAt + length };
      }
      index += closingRun;
      continue;
    }
    index += 1;
  }
  for (const position of visited) dead.add(position);
  return null;
}

/**
 * Index of the bracket/paren closing the one at `start`, skipping code spans; -1 if none.
 * Every opener met during the scan is resolved into `cache` (the walk from a nested opener is the
 * same walk), so repeated lookups on `[[[[…` / `[a]([a](…` stay linear instead of quadratic.
 */
function findClosing(src: string, start: number, open: string, close: string, cache: Map<number, number>): number {
  const cached = cache.get(start);
  if (cached !== undefined) return cached;
  const openers: number[] = [];
  let index = start;
  while (index < src.length) {
    const current = src[index];
    if (current === '\\') {
      index += 2;
      continue;
    }
    if (current === '`') {
      const end = codeSpanEnd(src, index);
      if (end !== -1) {
        index = end;
        continue;
      }
    }
    if (current === '\n' && open === '(') break;
    if (current === open) openers.push(index);
    else if (current === close && openers.length > 0) {
      cache.set(openers.pop() ?? index, index);
      if (openers.length === 0) return index;
    }
    index += 1;
  }
  for (const opener of openers) cache.set(opener, -1);
  return -1;
}

interface ClosingCache {
  brackets: Map<number, number>;
  parens: Map<number, number>;
}

interface LinkMatch {
  label: string;
  href: string | null;
  end: number;
}

function matchLink(src: string, start: number, cache: ClosingCache): LinkMatch | null {
  const labelEnd = findClosing(src, start, '[', ']', cache.brackets);
  if (labelEnd === -1 || src[labelEnd + 1] !== '(') return null;
  const destinationEnd = findClosing(src, labelEnd + 1, '(', ')', cache.parens);
  if (destinationEnd === -1) return null;
  const destination = src.slice(labelEnd + 2, destinationEnd).trim();
  // Drop an optional title: [x](url "title").
  const url = (destination.split(/\s+/)[0] ?? '').replace(/^<(.*)>$/, '$1');
  return { label: src.slice(start + 1, labelEnd), href: toSafeHref(url), end: destinationEnd + 1 };
}

function pushText(nodes: MarkdownInline[], text: string): void {
  if (!text) return;
  const last = nodes[nodes.length - 1];
  if (last?.type === 'text') nodes[nodes.length - 1] = { type: 'text', text: last.text + text };
  else nodes.push({ type: 'text', text });
}

function emphasisNode(delimiter: string, children: MarkdownInline[]): MarkdownInline {
  if (delimiter.length === 3) return { type: 'strong', children: [{ type: 'emphasis', children }] };
  return delimiter.length === 2 ? { type: 'strong', children } : { type: 'emphasis', children };
}

/** Parses inline markdown. Exported for tests and single-line consumers. */
export function parseInline(src: string, depth = 0): MarkdownInline[] {
  const nodes: MarkdownInline[] = [];
  const emphasisMemo: EmphasisMemo = new Map();
  const closingCache: ClosingCache = { brackets: new Map(), parens: new Map() };
  let buffer = '';
  const flush = () => {
    pushText(nodes, buffer);
    buffer = '';
  };

  let index = 0;
  while (index < src.length) {
    const char = src[index] ?? '';

    if (char === '\\' && ESCAPABLE.test(src[index + 1] ?? '')) {
      buffer += src[index + 1];
      index += 2;
      continue;
    }

    if (char === '\n') {
      flush();
      nodes.push({ type: 'lineBreak' });
      index += 1;
      continue;
    }

    if (char === '`') {
      const run = runLength(src, index, '`');
      const close = findBacktickRun(src, index + run, run);
      if (close !== -1) {
        flush();
        nodes.push({ type: 'inlineCode', code: normalizeCodeSpan(src.slice(index + run, close)) });
        index = close + run;
      } else {
        buffer += src.slice(index, index + run);
        index += run;
      }
      continue;
    }

    if ((char === '*' || char === '_') && depth < MAX_INLINE_DEPTH) {
      const match = matchEmphasis(src, index, emphasisMemo);
      if (match) {
        flush();
        nodes.push(emphasisNode(match.delimiter, parseInline(match.inner, depth + 1)));
        index = match.end;
        continue;
      }
      const run = runLength(src, index, char);
      buffer += src.slice(index, index + run);
      index += run;
      continue;
    }

    if (char === '[' && depth < MAX_INLINE_DEPTH) {
      const link = matchLink(src, index, closingCache);
      if (link) {
        flush();
        const children = parseInline(link.label, depth + 1);
        if (link.href) {
          nodes.push({ type: 'link', href: link.href, children });
        } else {
          // Unsafe/relative href (javascript:, data:, ./x...): keep only the label, as text.
          for (const child of children) {
            if (child.type === 'text') pushText(nodes, child.text);
            else nodes.push(child);
          }
        }
        index = link.end;
        continue;
      }
    }

    if (char === '<') {
      ANGLE_AUTOLINK.lastIndex = index;
      const match = ANGLE_AUTOLINK.exec(src);
      const href = match ? toSafeHref(match[1] ?? '') : null;
      if (match && href) {
        flush();
        nodes.push({ type: 'link', href, children: [{ type: 'text', text: href.replace(/^mailto:/i, '') }] });
        index += match[0].length;
        continue;
      }
    }

    if (char === 'h' && !isAlphanumeric(src[index - 1])) {
      BARE_URL.lastIndex = index;
      const match = BARE_URL.exec(src);
      const href = match ? toSafeHref(match[0]) : null;
      if (match && href) {
        flush();
        nodes.push({ type: 'link', href, children: [{ type: 'text', text: href }] });
        index += match[0].length;
        continue;
      }
    }

    buffer += char;
    index += 1;
  }

  flush();
  return nodes;
}

/* ------------------------------------------------------------------------------------------------
 * Plain-text projection (read-aloud / TTS)
 * ---------------------------------------------------------------------------------------------- */

function inlineToPlainText(nodes: readonly MarkdownInline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return node.text;
        case 'inlineCode':
          return node.code;
        case 'lineBreak':
          return '\n';
        default:
          return inlineToPlainText(node.children);
      }
    })
    .join('');
}

function blocksToPlainText(blocks: readonly MessageBlock[]): string {
  return blocks
    .map((block): string => {
      switch (block.type) {
        case 'paragraph':
        case 'heading':
          return inlineToPlainText(block.children);
        case 'code':
          return block.code;
        case 'blockquote':
          return blocksToPlainText(block.blocks);
        case 'thematicBreak':
          return '';
        case 'list':
          return block.items
            .map((item, position) => {
              const prefix = block.ordered ? `${(block.start ?? 1) + position}. ` : '';
              return `${prefix}${blocksToPlainText(item.blocks)}`;
            })
            .join('\n');
        default:
          return '';
      }
    })
    .filter((part) => part.trim() !== '')
    .join('\n\n');
}

/** Markdown → readable text without syntax (```, **, #, links' URLs). Used for read-aloud. */
export function markdownToPlainText(text: string): string {
  return blocksToPlainText(parseMessageMarkdown(text)).trim();
}
