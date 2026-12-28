import { vi } from 'vitest';
import { SearxngClient, simplifySearchQuery } from './searxng.client.js';

function jsonRes(results: { title: string; url: string; content?: string; engine?: string }[]): Response {
  return new Response(JSON.stringify({ results }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('SearxngClient', () => {
  const config = { searxngBaseUrl: 'http://searxng:8080' };

  it('simplifies verbose dated Spanish news queries into concise keywords', () => {
    expect(
      simplifySearchQuery('resumen de noticias políticas y económicas de ayer 27 de diciembre de 2026 en Argentina'),
    ).toBe('noticias políticas económicas Argentina');
    expect(simplifySearchQuery('últimas noticias economía mundo hoy 2026')).toBe('últimas noticias economía mundo');
  });

  it('returns immediately in 1 fetch when the exact query has hits', async () => {
    const fetchMock = vi.fn(async () =>
      jsonRes([{ title: 'Titular real', url: 'https://example.com/a', content: 'Resumen breve' }]),
    );
    const client = new SearxngClient(config as never, fetchMock as never);

    const results = await client.search('noticias argentina', {
      categories: 'news',
      timeRange: 'day',
      signal: new AbortController().signal,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results).toEqual([{ title: 'Titular real', url: 'https://example.com/a', snippet: 'Resumen breve' }]);
  });

  it('progressively widens timeRange day -> week -> general web -> simplified query on empty results', async () => {
    const urlsSeen: string[] = [];
    const fetchMock = vi.fn(async (url: URL | string) => {
      const u = url instanceof URL ? url : new URL(String(url));
      urlsSeen.push(`${u.searchParams.get('q')}|cat=${u.searchParams.get('categories') ?? ''}|tr=${u.searchParams.get('time_range') ?? ''}`);
      if (urlsSeen.length < 4) return jsonRes([]);
      return jsonRes([{ title: 'Nota encontrada', url: 'https://example.com/nota', content: 'Contenido' }]);
    });
    const client = new SearxngClient(config as never, fetchMock as never);

    const results = await client.search('noticias políticas y económicas de ayer 27 de diciembre de 2026 Argentina', {
      categories: 'news',
      timeRange: 'day',
      language: 'es',
      signal: new AbortController().signal,
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(urlsSeen[0]).toContain('cat=news|tr=day');
    expect(urlsSeen[1]).toContain('cat=news|tr=week');
    expect(urlsSeen[2]).toContain('cat=|tr=');
    expect(urlsSeen[3]).toBe('noticias políticas económicas Argentina|cat=|tr=');
    expect(results).toHaveLength(1);
    expect(results[0]!.url).toBe('https://example.com/nota');
  });
});
