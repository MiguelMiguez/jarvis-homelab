/**
 * Typed AST produced by `parseMessageMarkdown` (utils/markdown.ts) and rendered by
 * <MarkdownContent>. Only plain data: no HTML strings are ever carried, so rendering is
 * always done with React elements (text is escaped by React).
 */

/** Inline (phrasing) nodes inside paragraphs, headings and links. */
export type MarkdownInline =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'strong'; readonly children: readonly MarkdownInline[] }
  | { readonly type: 'emphasis'; readonly children: readonly MarkdownInline[] }
  | { readonly type: 'inlineCode'; readonly code: string }
  /** `href` is guaranteed to use http:, https: or mailto: (unsafe links become plain text). */
  | { readonly type: 'link'; readonly href: string; readonly children: readonly MarkdownInline[] }
  /** Single newline inside a paragraph (chat replies expect line breaks to be kept). */
  | { readonly type: 'lineBreak' };

export type MarkdownHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** One list item; holds full blocks so paragraphs, code fences and nested lists can live inside. */
export interface MarkdownListItem {
  readonly blocks: readonly MessageBlock[];
}

/** Block-level nodes. */
export type MessageBlock =
  | { readonly type: 'paragraph'; readonly children: readonly MarkdownInline[] }
  | { readonly type: 'heading'; readonly level: MarkdownHeadingLevel; readonly children: readonly MarkdownInline[] }
  | {
      readonly type: 'list';
      readonly ordered: boolean;
      /** First number of an ordered list (`3.` → 3); null for unordered lists. */
      readonly start: number | null;
      readonly items: readonly MarkdownListItem[];
    }
  | {
      readonly type: 'code';
      /** Fence info string's first word (`bash`, `ts`...), null when absent or invalid. */
      readonly language: string | null;
      readonly code: string;
      /** False while the closing fence has not arrived yet (streaming). */
      readonly closed: boolean;
    }
  | { readonly type: 'blockquote'; readonly blocks: readonly MessageBlock[] }
  | { readonly type: 'thematicBreak' };

export type MessageBlockType = MessageBlock['type'];
export type MarkdownInlineType = MarkdownInline['type'];
