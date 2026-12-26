const ABBREVIATIONS = /(?:^|\s)(?:ej|sr|sra|srta|dr|dra|ing|lic|etc|aprox|pág|pag|fig|nro|no|vs|p\.ej)\.$/i;

const DEFAULT_MIN_SENTENCE_CHARS = 12;
const DEFAULT_MAX_CHUNK_CHARS = 380;

/** Removes Markdown syntax and fenced code blocks so Piper reads natural prose. */
export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/[>*#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitLongChunk(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const out: string[] = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    let cut = remaining.lastIndexOf(' ', maxChars);
    if (cut < Math.floor(maxChars / 2)) cut = maxChars;
    const part = remaining.slice(0, cut).trim();
    if (part) out.push(part);
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) out.push(remaining);
  return out;
}

/**
 * Incremental sentence splitter for streaming LLM deltas -> Piper TTS.
 * Skips fenced code blocks, common Spanish abbreviations, and numeric decimals/IPs.
 */
export class SentenceStreamSplitter {
  private buffer = '';
  private inCodeBlock = false;
  private readonly minChars: number;
  private readonly maxChars: number;

  constructor(minChars = DEFAULT_MIN_SENTENCE_CHARS, maxChars = DEFAULT_MAX_CHUNK_CHARS) {
    this.minChars = minChars;
    this.maxChars = maxChars;
  }

  push(delta: string): string[] {
    if (!delta) return [];
    const emitted: string[] = [];
    let cursor = 0;

    while (cursor < delta.length) {
      const fence = delta.indexOf('```', cursor);
      if (fence === -1) {
        if (!this.inCodeBlock) this.buffer += delta.slice(cursor);
        break;
      }
      if (!this.inCodeBlock) {
        this.buffer += delta.slice(cursor, fence);
        emitted.push(...this.drainBuffer(true));
      }
      this.inCodeBlock = !this.inCodeBlock;
      cursor = fence + 3;
    }

    emitted.push(...this.drainBuffer(false));
    return emitted;
  }

  flush(): string[] {
    const out = this.drainBuffer(true);
    this.buffer = '';
    this.inCodeBlock = false;
    return out;
  }

  private drainBuffer(force: boolean): string[] {
    const out: string[] = [];

    while (true) {
      const boundary = this.findBoundary(this.buffer);
      if (boundary === -1) break;
      const raw = this.buffer.slice(0, boundary);
      const cleaned = stripMarkdownForSpeech(raw);
      if (cleaned.length < this.minChars && !force) break;
      this.buffer = this.buffer.slice(boundary);
      if (cleaned) out.push(...splitLongChunk(cleaned, this.maxChars));
    }

    if (force) {
      const tail = stripMarkdownForSpeech(this.buffer);
      this.buffer = '';
      if (tail) out.push(...splitLongChunk(tail, this.maxChars));
    } else if (this.buffer.length > this.maxChars * 1.5) {
      const cleaned = stripMarkdownForSpeech(this.buffer);
      if (cleaned.length > this.maxChars) {
        const parts = splitLongChunk(cleaned, this.maxChars);
        const last = parts.pop() ?? '';
        out.push(...parts);
        this.buffer = last;
      }
    }

    return out;
  }

  private findBoundary(text: string): number {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      // Double newline ends a paragraph or heading.
      if (ch === '\n' && text[i + 1] === '\n') {
        const candidate = stripMarkdownForSpeech(text.slice(0, i));
        if (candidate.length >= this.minChars) return i + 2;
      }
      if (ch === '.' || ch === '!' || ch === '?' || ch === '…') {
        const next = text[i + 1];
        // Wait for following whitespace/newline or end of a long buffer before deciding.
        if (next === undefined) return -1;
        if (next !== ' ' && next !== '\n' && next !== '\t' && next !== '\r') continue;

        if (ch === '.') {
          const prev = text[i - 1] ?? '';
          // Skip decimals / IPs (e.g. 3.14, 127.0.0.1).
          if (/\d/.test(prev) && (next === ' ' ? false : true)) continue;
          const prefix = text.slice(0, i + 1);
          if (ABBREVIATIONS.test(prefix)) continue;
        }
        const cleaned = stripMarkdownForSpeech(text.slice(0, i + 1));
        if (cleaned.length >= this.minChars) return i + 1;
      }
    }
    return -1;
  }
}
