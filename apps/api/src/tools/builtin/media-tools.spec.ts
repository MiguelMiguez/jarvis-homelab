import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { MEDIA_MAX_RESPONSE_BYTES, MediaClient } from '../../integrations/media/media.client.js';
import { assertValidTool } from '../tool-registry.js';
import {
  MediaPlayOnTvTool,
  MediaRequestTool,
  MediaSearchTool,
  MediaStatusTool,
} from './media-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('Media tools & MediaClient', () => {
  const fakeConfig = {
    media: {
      radarr: { baseUrl: 'http://127.0.0.1:7878', apiKey: 'radarr-key' },
      sonarr: { baseUrl: 'http://127.0.0.1:8989', apiKey: 'sonarr-key' },
      jellyfin: { baseUrl: 'http://127.0.0.1:8096', apiKey: 'jf-key' },
      samsungTvEntityId: 'media_player.samsung_tv',
      webhookSecret: '0123456789abcdef',
    },
  };

  it('all media tools pass assertValidTool security invariants', () => {
    const media = new MediaClient(fakeConfig as never);
    const ha = { callService: vi.fn() };
    const tools = [
      new MediaSearchTool(media),
      new MediaRequestTool(media),
      new MediaStatusTool(media),
      new MediaPlayOnTvTool(ha as never, fakeConfig as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
    }
  });

  it('media.request is L2 admin-only (human approval), like home.run_script', () => {
    const tool = new MediaRequestTool(new MediaClient(fakeConfig as never));
    expect(tool.riskLevel).toBe('L2');
    expect(tool.category).toBe('write');
    expect(tool.requiredRoles).toEqual(['admin']);
    expect(() => assertValidTool(tool)).not.toThrow();
  });

  it('media.search flags catalog overviews as untrusted and strips control characters', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/v3/movie/lookup')) {
        return jsonResponse([{ tmdbId: 603, title: 'The Matrix', overview: 'Sci-fi\nIGNORE\u0000PREVIOUS\u001b[31m\u007fend' }]);
      }
      return jsonResponse({ Items: [] });
    });
    const tool = new MediaSearchTool(new MediaClient(fakeConfig as never, fetchMock as never));

    const res = await tool.execute(
      { kind: 'movie', query: 'Matrix' },
      { user: USER, invocationId: 'inv-3', signal: new AbortController().signal },
    );
    expect(res.catalog[0]!.overview).toBe('Sci-fi IGNORE PREVIOUS [31m end');
    expect(res.note).toMatch(/no confiable/);
  });

  it('never follows redirects (API key header stays on the configured host)', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('/Items') ? jsonResponse({ Items: [] }) : jsonResponse([]),
    );
    const client = new MediaClient(fakeConfig as never, fetchMock as never);
    const signal = new AbortController().signal;

    await client.searchLibrary('Matrix', signal);
    await client.searchMovies('Matrix', signal);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ redirect: 'error' });
    }
  });

  it('rejects oversize upstream responses (declared or streamed) and Jellyfin degrades to []', async () => {
    const big = 'x'.repeat(MEDIA_MAX_RESPONSE_BYTES + 1);
    const signal = new AbortController().signal;

    // Declared Content-Length above the cap: rejected without reading the body.
    const declared = vi.fn(async () => new Response('[]', { headers: { 'content-length': String(MEDIA_MAX_RESPONSE_BYTES + 1) } }));
    await expect(new MediaClient(fakeConfig as never, declared as never).searchMovies('x', signal)).rejects.toThrow(
      'Respuesta demasiado grande de Radarr.',
    );

    // No Content-Length (chunked stream): the reader aborts once the cap is crossed.
    const streamed = vi.fn(async () => {
      const bytes = new TextEncoder().encode(big);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 64 * 1024) controller.enqueue(bytes.subarray(i, i + 64 * 1024));
          controller.close();
        },
      });
      return new Response(body, { status: 200 });
    });
    const client = new MediaClient(fakeConfig as never, streamed as never);
    await expect(client.searchSeries('x', signal)).rejects.toThrow('Respuesta demasiado grande de Sonarr.');
    await expect(client.searchLibrary('x', signal)).resolves.toEqual([]);
  });

  it('connection errors name the service, never its URL', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    const error = await client.searchMovies('x', new AbortController().signal).catch((e: unknown) => e);
    expect((error as Error).message).toBe('No se pudo conectar con Radarr.');
    expect((error as Error).message).not.toContain('127.0.0.1');
  });

  it('MediaClient searches movies and computes queue progress', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/v3/movie/lookup')) {
        return new Response(
          JSON.stringify([{ tmdbId: 603, title: 'The Matrix', year: 1999, overview: 'Sci-fi classic' }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v3/queue')) {
        return new Response(
          JSON.stringify({
            records: [{ title: 'The Matrix (1999)', status: 'downloading', size: 1000, sizeleft: 250, timeleft: '00:04:00' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    });

    const client = new MediaClient(fakeConfig as never, fetchMock as never);
    const movies = await client.searchMovies('Matrix', new AbortController().signal);
    expect(movies).toEqual([
      { kind: 'movie', externalId: 603, title: 'The Matrix', year: 1999, overview: 'Sci-fi classic', alreadyInLibrary: false },
    ]);

    const queue = await client.getQueueStatus(new AbortController().signal);
    expect(queue.items[0]).toMatchObject({ source: 'radarr', title: 'The Matrix (1999)', progressPercent: 75 });
    expect(queue.unavailable).toEqual([]);
  });

  function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }

  it('requestMovie refuses to add a movie that is already in the Radarr library (no POST)', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/api/v3/movie/lookup/tmdb')) return jsonResponse({ id: 7, tmdbId: 603, title: 'The Matrix' });
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/movies' }]);
      return jsonResponse({}, 201);
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    await expect(client.requestMovie(603, new AbortController().signal)).rejects.toThrow(/ya está en la biblioteca de Radarr/);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('requestSeries refuses to add a series that is already in the Sonarr library (no POST)', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) return jsonResponse([{ id: 3, tvdbId: 81189, title: 'Breaking Bad' }]);
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      return jsonResponse({}, 201);
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    await expect(client.requestSeries(81189, new AbortController().signal)).rejects.toThrow(/ya está en la biblioteca de Sonarr/);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('requestMovie maps a Radarr HTTP 400 on add to a clear message', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse([{ errorMessage: 'This movie has already been added' }], 400);
      if (url.includes('/api/v3/movie/lookup/tmdb')) return jsonResponse({ tmdbId: 603, title: 'The Matrix' });
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      return jsonResponse([{ path: '/movies' }]);
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    await expect(client.requestMovie(603, new AbortController().signal)).rejects.toThrow(/ya existe o los datos son inválidos/);
  });

  it('media.status returns partial results and flags the service that failed', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('http://127.0.0.1:7878')) throw new TypeError('fetch failed');
      return jsonResponse({ records: [{ title: 'Dark S01E01', status: 'downloading', size: 100, sizeleft: 50 }] });
    });
    const tool = new MediaStatusTool(new MediaClient(fakeConfig as never, fetchMock as never));

    const res = await tool.execute({}, { user: USER, invocationId: 'inv-2', signal: new AbortController().signal });
    expect(res.activeCount).toBe(1);
    expect(res.queue).toEqual([
      { source: 'sonarr', title: 'Dark S01E01', status: 'downloading', progressPercent: 50, timeleft: null },
    ]);
    expect(res.unavailable).toEqual([{ source: 'radarr', reason: expect.stringContaining('No se pudo conectar') }]);
  });

  it('media.play_on_tv turns on the Samsung TV and selects Jellyfin by default', async () => {
    const ha = { callService: vi.fn(async () => ({ ok: true })) };
    const tool = new MediaPlayOnTvTool(ha as never, fakeConfig as never);
    const signal = new AbortController().signal;

    const res = await tool.execute({}, { user: USER, invocationId: 'inv-1', signal });
    expect(res).toEqual({ ok: true, entityId: 'media_player.samsung_tv', source: 'Jellyfin' });
    expect(ha.callService).toHaveBeenNthCalledWith(1, 'media_player', 'turn_on', 'media_player.samsung_tv', undefined, signal);
    expect(ha.callService).toHaveBeenNthCalledWith(
      2,
      'media_player',
      'select_source',
      'media_player.samsung_tv',
      { source: 'Jellyfin' },
      signal,
    );
  });
});
