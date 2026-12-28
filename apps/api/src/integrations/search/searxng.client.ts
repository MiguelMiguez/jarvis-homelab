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

  async search(
    query: string,
    options: {
      limit?: number;
      language?: string;
      timeRange?: 'day' | 'week' | 'month' | 'year';
      categories?: 'general' | 'news';
      signal: AbortSignal;
    },
  ): Promise<WebSearchResultItem[]> {
    const baseUrl = this.config.searxngBaseUrl;
    if (!baseUrl) {
      throw new ToolError('execution_failed', 'Búsqueda web local (SearXNG) no está configurada todavía.');
    }

    const limit = Math.min(Math.max(options.limit ?? 5, 1), 5);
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
