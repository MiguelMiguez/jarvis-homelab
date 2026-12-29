export interface ParsedStreamPiece {
  type: 'thinking' | 'delta';
  text: string;
}

const OPEN_TAG = '<think>';
const CLOSE_TAG = '</think>';

/** Returns the length of the longest suffix of `text` that is a proper prefix of `tag`. */
function partialTagSuffixLength(text: string, tag: string): number {
  const maxCheck = Math.min(text.length, tag.length - 1);
  for (let len = maxCheck; len >= 1; len--) {
    if (text.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

/**
 * Incremental parser that splits `<think>...</think>` blocks from regular assistant content
 * even when tags are split across stream chunks (e.g. `<thi` + `nk>`).
 */
export class ThinkingTagParser {
  private insideThink = false;
  private buffer = '';

  push(chunk: string): ParsedStreamPiece[] {
    if (!chunk) return [];
    this.buffer += chunk;
    const out: ParsedStreamPiece[] = [];

    while (this.buffer.length > 0) {
      const targetTag = this.insideThink ? CLOSE_TAG : OPEN_TAG;
      const idx = this.buffer.indexOf(targetTag);
      if (idx !== -1) {
        if (idx > 0) {
          this.appendPiece(out, this.insideThink ? 'thinking' : 'delta', this.buffer.slice(0, idx));
        }
        this.buffer = this.buffer.slice(idx + targetTag.length);
        this.insideThink = !this.insideThink;
        continue;
      }

      const hold = partialTagSuffixLength(this.buffer, targetTag);
      const emitEnd = this.buffer.length - hold;
      if (emitEnd > 0) {
        this.appendPiece(out, this.insideThink ? 'thinking' : 'delta', this.buffer.slice(0, emitEnd));
        this.buffer = this.buffer.slice(emitEnd);
      }
      break;
    }

    return out;
  }

  flush(): ParsedStreamPiece[] {
    if (!this.buffer) return [];
    const remaining = this.buffer;
    this.buffer = '';
    return [{ type: this.insideThink ? 'thinking' : 'delta', text: remaining }];
  }

  private appendPiece(out: ParsedStreamPiece[], type: 'thinking' | 'delta', text: string): void {
    const last = out.at(-1);
    if (last && last.type === type) {
      last.text += text;
    } else {
      out.push({ type, text });
    }
  }
}
