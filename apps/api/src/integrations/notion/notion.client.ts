import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_API_VERSION = '2022-06-28';
const NOTION_MAX_RESPONSE_BYTES = 1 * 1024 * 1024;
const NOTION_MAX_CONTENT_CHARS = 12_000;
const NOTION_MAX_RICH_TEXT_CHUNK = 1_800;
const NOTION_MAX_BLOCKS_PER_REQUEST = 50;
const NOTION_ID_RE = /^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/;
const NOTION_URL_ID_RE = /([0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?=[?#&/]|$)/;
const PLACEHOLDER_CONTENT_RE = /\[(?:noticia|t[ií]tulo|link|url|enlace)\s*\d*\]\(\s*url\s*\d*\s*\)|\(\s*URL\s*\d+\s*\)/i;
const INLINE_MARKDOWN_RE = /\[([^\]\n]+)\]\(((?:[^()\s]+|\([^()\s]*\))+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
const NUMBERED_LIST_RE = /^\d+\.\s+/;

// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export interface NotionSearchHit {
  id: string;
  object: 'page' | 'database';
  title: string;
  url: string | null;
  lastEditedTime: string | null;
}

export interface NotionPageContent {
  id: string;
  title: string;
  url: string | null;
  lastEditedTime: string | null;
  content: string;
  truncated: boolean;
}

export interface NotionDatabaseRow {
  id: string;
  url: string | null;
  lastEditedTime: string | null;
  properties: Record<string, string>;
}

export interface NotionCreatedPage {
  id: string;
  title: string;
  url: string | null;
}

interface RawRichText {
  plain_text?: string;
}

interface RawPropertyValue {
  type?: string;
  title?: RawRichText[];
  rich_text?: RawRichText[];
  number?: number | null;
  select?: { name?: string } | null;
  multi_select?: { name?: string }[];
  status?: { name?: string } | null;
  checkbox?: boolean;
  date?: { start?: string; end?: string | null } | null;
  url?: string | null;
  email?: string | null;
  phone_number?: string | null;
}

interface RawNotionObject {
  id?: string;
  object?: string;
  url?: string | null;
  last_edited_time?: string | null;
  title?: RawRichText[];
  properties?: Record<string, RawPropertyValue>;
}

interface RawNotionBlock {
  type?: string;
  paragraph?: { rich_text?: RawRichText[] };
  heading_1?: { rich_text?: RawRichText[] };
  heading_2?: { rich_text?: RawRichText[] };
  heading_3?: { rich_text?: RawRichText[] };
  bulleted_list_item?: { rich_text?: RawRichText[] };
  numbered_list_item?: { rich_text?: RawRichText[] };
  to_do?: { rich_text?: RawRichText[]; checked?: boolean };
  quote?: { rich_text?: RawRichText[] };
  callout?: { rich_text?: RawRichText[] };
  code?: { rich_text?: RawRichText[]; language?: string };
}

function sanitize(value: string): string {
  return value.replace(CONTROL_CHARS, ' ');
}

function extractPlainText(items?: RawRichText[]): string {
  if (!Array.isArray(items)) return '';
  return sanitize(items.map((item) => item.plain_text ?? '').join(''));
}

function extractTitleFromPage(raw: RawNotionObject): string {
  const props = raw.properties;
  if (props && typeof props === 'object') {
    for (const prop of Object.values(props)) {
      if (prop?.type === 'title') {
        const text = extractPlainText(prop.title).trim();
        if (text) return text;
      }
    }
  }
  return '(Sin título)';
}

function extractTitleFromDatabase(raw: RawNotionObject): string {
  const text = extractPlainText(raw.title).trim();
  return text || '(Base sin título)';
}

function extractPropertyValue(prop?: RawPropertyValue): string {
  if (!prop || typeof prop !== 'object') return '';
  switch (prop.type) {
    case 'title':
      return extractPlainText(prop.title);
    case 'rich_text':
      return extractPlainText(prop.rich_text);
    case 'number':
      return prop.number === null || prop.number === undefined ? '' : String(prop.number);
    case 'select':
      return sanitize(prop.select?.name ?? '');
    case 'multi_select':
      return (prop.multi_select ?? []).map((s) => sanitize(s.name ?? '')).filter(Boolean).join(', ');
    case 'status':
      return sanitize(prop.status?.name ?? '');
    case 'checkbox':
      return prop.checkbox ? 'true' : 'false';
    case 'date':
      if (!prop.date?.start) return '';
      return prop.date.end ? `${prop.date.start} -> ${prop.date.end}` : prop.date.start;
    case 'url':
      return sanitize(prop.url ?? '');
    case 'email':
      return sanitize(prop.email ?? '');
    case 'phone_number':
      return sanitize(prop.phone_number ?? '');
    default:
      return '';
  }
}

function formatBlock(block: RawNotionBlock): string {
  switch (block.type) {
    case 'heading_1':
      return `# ${extractPlainText(block.heading_1?.rich_text)}`;
    case 'heading_2':
      return `## ${extractPlainText(block.heading_2?.rich_text)}`;
    case 'heading_3':
      return `### ${extractPlainText(block.heading_3?.rich_text)}`;
    case 'bulleted_list_item':
      return `- ${extractPlainText(block.bulleted_list_item?.rich_text)}`;
    case 'numbered_list_item':
      return `1. ${extractPlainText(block.numbered_list_item?.rich_text)}`;
    case 'to_do':
      return `- [${block.to_do?.checked ? 'x' : ' '}] ${extractPlainText(block.to_do?.rich_text)}`;
    case 'quote':
      return `> ${extractPlainText(block.quote?.rich_text)}`;
    case 'callout':
      return `> ${extractPlainText(block.callout?.rich_text)}`;
    case 'code': {
      const lang = sanitize(block.code?.language ?? '');
      return `\`\`\`${lang}\n${extractPlainText(block.code?.rich_text)}\n\`\`\``;
    }
    case 'paragraph':
      return extractPlainText(block.paragraph?.rich_text);
    default:
      return '';
  }
}

interface NotionRichTextObject {
  type: 'text';
  text: { content: string; link?: { url: string } };
  annotations?: { bold?: boolean; italic?: boolean };
}

function splitRichTextChunks(
  text: string,
  extra?: { linkUrl?: string; bold?: boolean; italic?: boolean },
): NotionRichTextObject[] {
  const chunks: NotionRichTextObject[] = [];
  const annotations =
    extra?.bold || extra?.italic
      ? { ...(extra.bold ? { bold: true } : {}), ...(extra.italic ? { italic: true } : {}) }
      : undefined;
  const link = extra?.linkUrl ? { url: extra.linkUrl } : undefined;
  for (let i = 0; i < text.length; i += NOTION_MAX_RICH_TEXT_CHUNK) {
    const content = text.slice(i, i + NOTION_MAX_RICH_TEXT_CHUNK);
    chunks.push({
      type: 'text',
      text: link ? { content, link } : { content },
      ...(annotations ? { annotations } : {}),
    });
  }
  return chunks.length > 0 ? chunks : [{ type: 'text', text: { content: '' } }];
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseInlineMarkdownToRichText(text: string): NotionRichTextObject[] {
  const out: NotionRichTextObject[] = [];
  let lastIndex = 0;
  INLINE_MARKDOWN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_MARKDOWN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(...splitRichTextChunks(text.slice(lastIndex, match.index)));
    }
    const [full, linkLabel, linkUrl, boldText, italicText] = match;
    if (linkLabel !== undefined && linkUrl !== undefined) {
      if (isSafeHttpUrl(linkUrl)) {
        out.push(...splitRichTextChunks(linkLabel, { linkUrl }));
      } else {
        out.push(...splitRichTextChunks(full));
      }
    } else if (boldText !== undefined) {
      out.push(...splitRichTextChunks(boldText, { bold: true }));
    } else if (italicText !== undefined) {
      out.push(...splitRichTextChunks(italicText, { italic: true }));
    }
    lastIndex = match.index + full.length;
  }
  if (lastIndex < text.length) {
    out.push(...splitRichTextChunks(text.slice(lastIndex)));
  }
  return out.length > 0 ? out : [{ type: 'text', text: { content: '' } }];
}

function assertNoPlaceholderContent(content: string | undefined): void {
  if (content && PLACEHOLDER_CONTENT_RE.test(content)) {
    throw new ToolError(
      'invalid_arguments',
      'El contenido incluye placeholders sin completar (ej. [Noticia 1](URL1)). Esperá primero los resultados reales de búsqueda antes de escribir en Notion.',
    );
  }
}

export function markdownToNotionBlocks(text: string): Record<string, unknown>[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: Record<string, unknown>[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (blocks.length >= NOTION_MAX_BLOCKS_PER_REQUEST) break;

    if (line.startsWith('### ')) {
      blocks.push({ object: 'block', type: 'heading_3', heading_3: { rich_text: parseInlineMarkdownToRichText(line.slice(4)) } });
    } else if (line.startsWith('## ')) {
      blocks.push({ object: 'block', type: 'heading_2', heading_2: { rich_text: parseInlineMarkdownToRichText(line.slice(3)) } });
    } else if (line.startsWith('# ')) {
      blocks.push({ object: 'block', type: 'heading_1', heading_1: { rich_text: parseInlineMarkdownToRichText(line.slice(2)) } });
    } else if (/^- \[[xX]\] /.test(line)) {
      blocks.push({
        object: 'block',
        type: 'to_do',
        to_do: { rich_text: parseInlineMarkdownToRichText(line.slice(6)), checked: true },
      });
    } else if (line.startsWith('- [ ] ')) {
      blocks.push({
        object: 'block',
        type: 'to_do',
        to_do: { rich_text: parseInlineMarkdownToRichText(line.slice(6)), checked: false },
      });
    } else if (line.startsWith('- ') || line.startsWith('• ') || line.startsWith('* ')) {
      blocks.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: parseInlineMarkdownToRichText(line.slice(2)) },
      });
    } else if (NUMBERED_LIST_RE.test(line)) {
      blocks.push({
        object: 'block',
        type: 'numbered_list_item',
        numbered_list_item: { rich_text: parseInlineMarkdownToRichText(line.replace(NUMBERED_LIST_RE, '')) },
      });
    } else {
      blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: parseInlineMarkdownToRichText(line) } });
    }
  }
  return blocks;
}

export function extractNotionId(raw: string): string | null {
  const trimmed = raw.trim();
  if (NOTION_ID_RE.test(trimmed)) return trimmed;
  let candidate = trimmed;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      candidate = parsed.pathname;
    } catch {
      return null;
    }
  } else {
    candidate = trimmed.split(/[?#]/)[0] ?? trimmed;
  }
  const match = NOTION_URL_ID_RE.exec(candidate);
  return match?.[1] ?? null;
}

function assertNotionId(id: string, label: string): string {
  const extracted = extractNotionId(id);
  if (!extracted) {
    throw new ToolError(
      'invalid_arguments',
      `${label} no es un ID o URL válido de Notion. Invocá notion.search para obtener el ID real de la página.`,
    );
  }
  return extracted;
}

function normalizeNotionTitle(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = prev[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + cost);
      diag = temp;
    }
  }
  return prev[b.length]!;
}

async function readJsonCapped<T>(res: Response): Promise<T> {
  const tooLarge = () => new ToolError('execution_failed', 'Respuesta demasiado grande de Notion.');
  const declared = Number(res.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > NOTION_MAX_RESPONSE_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return {} as T;

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > NOTION_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return (text.trim() ? JSON.parse(text) : {}) as T;
}

/**
 * On-demand HTTP client for the Notion REST API (ADR-0029).
 * Tokens are sent exclusively via Authorization header and never logged or surfaced in errors.
 */
@Injectable()
export class NotionClient {
  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get isConfigured(): boolean {
    return this.config.notion !== null;
  }

  async search(
    query: string,
    filterType: 'page' | 'database' | 'all',
    limit: number,
    signal: AbortSignal,
  ): Promise<NotionSearchHit[]> {
    const pageSize = Math.max(1, Math.min(25, limit));
    const body: Record<string, unknown> = { page_size: pageSize };
    if (query.trim()) body.query = query.trim();
    if (filterType !== 'all') body.filter = { value: filterType, property: 'object' };

    const raw = await this.request<{ results?: RawNotionObject[] }>('/search', {
      method: 'POST',
      body: JSON.stringify(body),
    }, signal);

    return (raw.results ?? [])
      .filter((item): item is RawNotionObject & { id: string } => typeof item.id === 'string' && (item.object === 'page' || item.object === 'database'))
      .map((item) => {
        const object = item.object === 'database' ? 'database' : 'page';
        return {
          id: item.id,
          object,
          title: object === 'database' ? extractTitleFromDatabase(item) : extractTitleFromPage(item),
          url: item.url ?? null,
          lastEditedTime: item.last_edited_time ?? null,
        };
      });
  }

  async searchWithSuggestions(
    query: string,
    filterType: 'page' | 'database' | 'all',
    limit: number,
    signal: AbortSignal,
  ): Promise<{ items: NotionSearchHit[]; availableItems: NotionSearchHit[] }> {
    const items = await this.search(query, filterType, limit, signal);
    if (items.length > 0 || !query.trim()) {
      return { items, availableItems: [] };
    }
    const availableItems = await this.search('', filterType, 15, signal);
    return { items: [], availableItems };
  }

  async resolvePageId(rawIdOrTitle: string, signal: AbortSignal): Promise<string> {
    const direct = extractNotionId(rawIdOrTitle);
    if (direct) return direct;

    const target = normalizeNotionTitle(rawIdOrTitle);
    if (!target) {
      throw new ToolError(
        'invalid_arguments',
        'Indicá un ID, URL o título de página de Notion válido.',
      );
    }

    let candidates = await this.search(rawIdOrTitle, 'page', 5, signal);
    if (candidates.length === 0) {
      candidates = await this.search('', 'page', 15, signal);
    }

    const exact = candidates.filter((c) => normalizeNotionTitle(c.title) === target);
    if (exact.length === 1) return exact[0]!.id;

    const substring = candidates.filter((c) => {
      const nt = normalizeNotionTitle(c.title);
      return nt.length > 0 && (nt.includes(target) || target.includes(nt));
    });
    if (substring.length === 1) return substring[0]!.id;

    const closeTypo = candidates.filter((c) => {
      const nt = normalizeNotionTitle(c.title);
      return nt.length >= 4 && target.length >= 4 && levenshtein(nt, target) <= 2;
    });
    if (closeTypo.length === 1) return closeTypo[0]!.id;

    const list = candidates
      .slice(0, 8)
      .map((c) => `"${c.title}" (${c.id})`)
      .join(', ');
    throw new ToolError(
      'invalid_arguments',
      list
        ? `No se encontró una página única para "${rawIdOrTitle}". Páginas accesibles: ${list}.`
        : `No se encontró ninguna página accesible de Notion para "${rawIdOrTitle}".`,
    );
  }

  async readPage(pageId: string, maxBlocks: number, signal: AbortSignal): Promise<NotionPageContent> {
    const safeId = await this.resolvePageId(pageId, signal);
    const blockLimit = Math.max(1, Math.min(100, maxBlocks));
    const [page, blocksRes] = await Promise.all([
      this.request<RawNotionObject>(`/pages/${safeId}`, { method: 'GET' }, signal),
      this.request<{ results?: RawNotionBlock[]; has_more?: boolean }>(
        `/blocks/${safeId}/children?page_size=${blockLimit}`,
        { method: 'GET' },
        signal,
      ),
    ]);

    const lines = (blocksRes.results ?? []).map(formatBlock).filter((line) => line.length > 0);
    const full = lines.join('\n');
    const truncatedByChars = full.length > NOTION_MAX_CONTENT_CHARS;
    return {
      id: page.id ?? safeId,
      title: extractTitleFromPage(page),
      url: page.url ?? null,
      lastEditedTime: page.last_edited_time ?? null,
      content: truncatedByChars ? `${full.slice(0, NOTION_MAX_CONTENT_CHARS)}\n[...truncado...]` : full,
      truncated: Boolean(blocksRes.has_more) || truncatedByChars,
    };
  }

  async queryDatabase(
    databaseId: string,
    query: string | undefined,
    limit: number,
    signal: AbortSignal,
  ): Promise<NotionDatabaseRow[]> {
    const safeId = assertNotionId(databaseId, 'databaseId');
    const pageSize = Math.max(1, Math.min(25, limit));
    const raw = await this.request<{ results?: RawNotionObject[] }>(
      `/databases/${safeId}/query`,
      { method: 'POST', body: JSON.stringify({ page_size: query?.trim() ? 25 : pageSize }) },
      signal,
    );

    const needle = query?.trim().toLowerCase() ?? '';
    const rows: NotionDatabaseRow[] = [];
    for (const item of raw.results ?? []) {
      if (!item.id) continue;
      const properties: Record<string, string> = {};
      for (const [key, val] of Object.entries(item.properties ?? {})) {
        const rendered = extractPropertyValue(val);
        if (rendered) properties[key] = rendered.slice(0, 300);
      }
      if (needle) {
        const hay = Object.values(properties).join(' ').toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      rows.push({
        id: item.id,
        url: item.url ?? null,
        lastEditedTime: item.last_edited_time ?? null,
        properties,
      });
      if (rows.length >= pageSize) break;
    }
    return rows;
  }

  async createPage(
    input: { title: string; content?: string; parentPageId?: string; databaseId?: string },
    signal: AbortSignal,
  ): Promise<NotionCreatedPage> {
    const cfg = this.requireConfig();
    const title = input.title.trim();
    if (!title) {
      throw new ToolError('invalid_arguments', 'El título de la página no puede estar vacío.');
    }
    assertNoPlaceholderContent(input.content);

    let parent: Record<string, string>;
    let properties: Record<string, unknown>;
    if (input.databaseId) {
      const dbId = assertNotionId(input.databaseId, 'databaseId');
      try {
        const dbMeta = await this.request<{ properties?: Record<string, { type?: string }> }>(
          `/databases/${dbId}`,
          { method: 'GET' },
          signal,
        );
        const titleProp = Object.entries(dbMeta.properties ?? {}).find(([, meta]) => meta?.type === 'title')?.[0] ?? 'Name';
        parent = { database_id: dbId };
        properties = { [titleProp]: { title: [{ type: 'text', text: { content: title } }] } };
      } catch (err) {
        // If the model mistakenly passed a regular page ID in databaseId, Notion returns 404 or 400
        // ("Provided ID ... is a page, not a database") on GET /databases/:id.
        if (err instanceof ToolError && /no encontrado|is a page|not a database|HTTP 400/i.test(err.message)) {
          parent = { page_id: dbId };
          properties = { title: { title: [{ type: 'text', text: { content: title } }] } };
        } else {
          throw err;
        }
      }
    } else {
      const targetParent = input.parentPageId ?? cfg.defaultParentPageId;
      if (targetParent) {
        parent = { page_id: await this.resolvePageId(targetParent, signal) };
      } else {
        const accessible = await this.search('', 'page', 10, signal);
        const jarvisPage = accessible.filter((p) => normalizeNotionTitle(p.title) === 'jarvis');
        if (accessible.length === 1) {
          parent = { page_id: accessible[0]!.id };
        } else if (jarvisPage.length === 1) {
          parent = { page_id: jarvisPage[0]!.id };
        } else {
          const list = accessible
            .slice(0, 8)
            .map((p) => `"${p.title}" (${p.id})`)
            .join(', ');
          throw new ToolError(
            'invalid_arguments',
            list
              ? `Indicá parentPageId o databaseId (o configurá NOTION_DEFAULT_PARENT_PAGE_ID). Páginas accesibles: ${list}.`
              : 'Indicá parentPageId o databaseId, o configurá NOTION_DEFAULT_PARENT_PAGE_ID (no hay páginas accesibles).',
          );
        }
      }
      properties = { title: { title: [{ type: 'text', text: { content: title } }] } };
    }

    const body: Record<string, unknown> = { parent, properties };
    if (input.content?.trim()) {
      body.children = markdownToNotionBlocks(input.content);
    }

    const created = await this.request<RawNotionObject>('/pages', {
      method: 'POST',
      body: JSON.stringify(body),
    }, signal);

    return {
      id: created.id ?? '',
      title,
      url: created.url ?? null,
    };
  }

  async updatePageTitle(pageId: string, title: string, signal: AbortSignal): Promise<NotionCreatedPage> {
    const safeId = await this.resolvePageId(pageId, signal);
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      throw new ToolError('invalid_arguments', 'El nuevo título de la página no puede estar vacío.');
    }
    const existing = await this.request<RawNotionObject>(`/pages/${safeId}`, { method: 'GET' }, signal);
    const titleProp =
      Object.entries(existing.properties ?? {}).find(([, prop]) => prop?.type === 'title')?.[0] ?? 'title';
    const updated = await this.request<RawNotionObject>(
      `/pages/${safeId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          properties: {
            [titleProp]: { title: [{ type: 'text', text: { content: trimmedTitle } }] },
          },
        }),
      },
      signal,
    );
    return {
      id: updated.id ?? safeId,
      title: trimmedTitle,
      url: updated.url ?? null,
    };
  }

  async appendBlocks(pageId: string, content: string, signal: AbortSignal): Promise<{ pageId: string; appendedBlocks: number }> {
    assertNoPlaceholderContent(content);
    const safeId = await this.resolvePageId(pageId, signal);
    const children = markdownToNotionBlocks(content);
    if (children.length === 0) {
      throw new ToolError('invalid_arguments', 'El contenido a agregar no puede estar vacío.');
    }
    await this.request<unknown>(`/blocks/${safeId}/children`, {
      method: 'PATCH',
      body: JSON.stringify({ children }),
    }, signal);
    return { pageId: safeId, appendedBlocks: children.length };
  }

  async archivePage(pageId: string, signal: AbortSignal): Promise<{ id: string; archived: true; url: string | null }> {
    const safeId = await this.resolvePageId(pageId, signal);
    const updated = await this.request<RawNotionObject>(
      `/pages/${safeId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ archived: true }),
      },
      signal,
    );
    return {
      id: updated.id ?? safeId,
      archived: true,
      url: updated.url ?? null,
    };
  }

  private requireConfig() {
    const cfg = this.config.notion;
    if (!cfg) {
      throw new ToolError('execution_failed', 'Notion no está configurado todavía (falta NOTION_TOKEN).');
    }
    return cfg;
  }

  private async request<T>(path: string, init: RequestInit, signal: AbortSignal): Promise<T> {
    const cfg = this.requireConfig();
    let res: Response;
    try {
      res = await this.fetchFn(`${NOTION_API_BASE}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Notion-Version': NOTION_API_VERSION,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        redirect: 'error',
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con la API de Notion.');
    }

    if (res.status === 401 || res.status === 403) {
      throw new ToolError('execution_failed', 'Token de Notion inválido o sin permisos sobre el recurso.');
    }
    if (res.status === 404) {
      throw new ToolError('execution_failed', 'Recurso de Notion no encontrado o no compartido con la integración.');
    }
    if (res.status === 429) {
      throw new ToolError('execution_failed', 'Notion limitó temporalmente las consultas (HTTP 429).');
    }
    if (!res.ok) {
      let detail = '';
      try {
        const rawText = (await res.text()).slice(0, 2_000);
        if (rawText.trim()) {
          const parsed = JSON.parse(rawText) as { code?: unknown; message?: unknown };
          const code = typeof parsed.code === 'string' ? sanitize(parsed.code).trim() : '';
          const msg = typeof parsed.message === 'string' ? sanitize(parsed.message).trim() : '';
          const combined = [code && msg ? `${code}: ${msg}` : msg || code].filter(Boolean).join('');
          if (combined) {
            detail = combined
              .replace(cfg.token, '[REDACTED]')
              .replace(/(?:ntn|secret|Bearer)[_\s-][A-Za-z0-9._-]{8,}/gi, '[REDACTED]')
              .slice(0, 300);
          }
        }
      } catch {
        detail = '';
      }
      throw new ToolError(
        'execution_failed',
        detail ? `Notion respondió HTTP ${res.status}: ${detail}` : `Notion respondió HTTP ${res.status}.`,
      );
    }
    if (res.status === 204 || res.headers.get('content-length') === '0') {
      return {} as T;
    }
    return readJsonCapped<T>(res);
  }
}
