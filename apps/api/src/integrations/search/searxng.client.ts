import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  engine?: string;
}

interface SearxngResponse {
  results?: { title?: string; url?: string; content?: string; engine?: string }[];
}

const MAX_SNIPPET_CHARS = 280;
const MAX_TITLE_CHARS = 140;
const MIN_LIMIT = 1;
const MAX_LIMIT = 8;
const DEFAULT_LIMIT = 6;

const SPANISH_MONTHS =
  'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre';
const DATE_PHRASE_RE = new RegExp(`\\b(?:el\\s+)?\\d{1,2}\\s+de\\s+(?:${SPANISH_MONTHS})(?:\\s+de\\s+\\d{4})?\\b`, 'gi');
const YEAR_RE = /\b20\d{2}\b/g;
const META_PHRASES_RE = /\b(?:dia anterior|d[ií]a anterior|m[aá]s relevantes?|m[aá]s importantes?|resumen de|ayer|hoy)\b/gi;
const STOPWORDS = new Set(['de', 'la', 'el', 'los', 'las', 'del', 'y', 'en', 'a', 'para', 'por', 'con', 'sobre']);

export interface SearxngSearchOptions {
  limit?: number;
  language?: string;
  timeRange?: 'day' | 'week' | 'month' | 'year';
  categories?: 'general' | 'news';
  signal: AbortSignal;
}

/**
 * Strips Spanish dates, years, temporal meta-phrases and stopwords to turn verbose prompts
 * into short keyword queries that SearXNG engines match reliably.
 */
export function simplifySearchQuery(raw: string): string {
  const cleaned = raw
    .replace(DATE_PHRASE_RE, ' ')
    .replace(YEAR_RE, ' ')
    .replace(META_PHRASES_RE, ' ')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => {
      if (!word) return false;
      const lower = word.toLowerCase();
      return !STOPWORDS.has(lower);
    })
    .slice(0, 6)
    .join(' ');
  return cleaned.trim();
}

/**
 * Private local web search client backed by SearXNG (ADR-0024).
 * Snippets are truncated to bound prompt-injection surface and context token usage.
 */
@Injectable()
export class SearxngClient {
  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return this.config.searxngBaseUrl !== null;
  }

  async search(query: string, options: SearxngSearchOptions): Promise<WebSearchResultItem[]> {
    const baseUrl = this.config.searxngBaseUrl;
    if (!baseUrl) {
      throw new ToolError('execution_failed', 'Búsqueda web local (SearXNG) no está configurada todavía.');
    }

    const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, MIN_LIMIT), MAX_LIMIT);
    const trimmed = query.trim();

    // 1) Exact query + options.
    let results = await this.queryOnce(baseUrl, trimmed, limit, options);
    if (results.length > 0) return results;

    // 2) If timeRange was 'day', widen to 'week'.
    if (options.timeRange === 'day') {
      results = await this.queryOnce(baseUrl, trimmed, limit, { ...options, timeRange: 'week' });
      if (results.length > 0) return results;
    }

    // 3) If categories or timeRange was restricted, retry general web.
    if (options.categories || options.timeRange) {
      results = await this.queryOnce(baseUrl, trimmed, limit, {
        language: options.language,
        signal: options.signal,
      });
      if (results.length > 0) return results;
    }

    // 4) Simplify verbose/dated Spanish queries and retry general web.
    const simplified = simplifySearchQuery(trimmed);
    if (simplified.length >= 3 && simplified.toLowerCase() !== trimmed.toLowerCase()) {
      results = await this.queryOnce(baseUrl, simplified, limit, {
        language: options.language,
        signal: options.signal,
      });
    }

    return results;
  }

  private async queryOnce(
    baseUrl: string,
    query: string,
    limit: number,
    options: Pick<SearxngSearchOptions, 'language' | 'timeRange' | 'categories' | 'signal'>,
  ): Promise<WebSearchResultItem[]> {
    const url = new URL('/search', baseUrl);
    url.searchParams.set('q', query);
    url.searchParams.set('format', 'json');
    if (options.language) url.searchParams.set('language', options.language);
    if (options.timeRange) url.searchParams.set('time_range', options.timeRange);
    if (options.categories) url.searchParams.set('categories', options.categories);

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: options.signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con SearXNG.');
    }

    if (!res.ok) {
      throw new ToolError('execution_failed', `SearXNG respondió HTTP ${res.status}`);
    }

    let body: SearxngResponse;
    try {
      body = (await res.json()) as SearxngResponse;
    } catch {
      throw new ToolError('execution_failed', 'Respuesta inválida de SearXNG.');
    }

    return (body.results ?? [])
      .filter((r) => typeof r.url === 'string' && typeof r.title === 'string')
      .slice(0, limit)
      .map((r) => ({
        title: (r.title ?? '').trim().slice(0, MAX_TITLE_CHARS),
        url: (r.url ?? '').trim(),
        snippet: (r.content ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_SNIPPET_CHARS),
        ...(r.engine ? { engine: r.engine } : {}),
      }));
  }
}
