import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { MEDIA_MAX_RESPONSE_BYTES, MediaClient } from '../../integrations/media/media.client.js';
import { assertValidTool } from '../tool-registry.js';
import {
  MediaCancelDownloadTool,
  MediaPlayOnTvTool,
  MediaRequestArgs,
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
      new MediaCancelDownloadTool(media),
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
    const jellyfinHeaders = fetchMock.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(jellyfinHeaders.Authorization).toBe('MediaBrowser Token="jf-key"');
    expect(jellyfinHeaders['X-Emby-Token']).toBeUndefined();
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

  it('requestSeries defaults to firstSeason monitoring when season is omitted', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([{ tvdbId: 75897, title: 'South Park', seasons: [{ seasonNumber: 0 }, { seasonNumber: 1 }, { seasonNumber: 2 }] }]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (init?.method === 'POST' && url.endsWith('/api/v3/series')) return jsonResponse({ id: 10, tvdbId: 75897, title: 'South Park' }, 201);
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    const res = await client.requestSeries(75897, new AbortController().signal);
    expect(res).toEqual({ added: true, title: 'South Park', tvdbId: 75897, season: 1 });
    const postCall = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/series') && init?.method === 'POST');
    expect(JSON.parse(postCall![1]!.body as string).addOptions).toEqual({
      monitor: 'firstSeason',
      searchForMissingEpisodes: true,
    });
  });

  it('requestSeries with season > 1 adds unmonitored, monitors that season episodes, and runs SeasonSearch', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([
          { tvdbId: 75897, title: 'South Park', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }, { seasonNumber: 3 }] },
        ]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (init?.method === 'POST' && url.endsWith('/api/v3/series')) return jsonResponse({ id: 10, tvdbId: 75897, title: 'South Park' }, 201);
      if (url.includes('/api/v3/episode?seriesId=10&seasonNumber=3')) return jsonResponse([{ id: 301 }, { id: 302 }]);
      if (init?.method === 'PUT' && url.endsWith('/api/v3/episode/monitor')) return new Response(null, { status: 204 });
      if (init?.method === 'POST' && url.endsWith('/api/v3/command')) return jsonResponse({ id: 99 }, 201);
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    const res = await client.requestSeries(75897, new AbortController().signal, 3);
    expect(res).toEqual({ added: true, title: 'South Park', tvdbId: 75897, season: 3 });

    const seriesPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/series') && init?.method === 'POST');
    expect(JSON.parse(seriesPost![1]!.body as string).addOptions).toEqual({
      monitor: 'none',
      searchForMissingEpisodes: false,
    });
    const monitorPut = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/episode/monitor') && init?.method === 'PUT');
    expect(JSON.parse(monitorPut![1]!.body as string)).toEqual({ episodeIds: [301, 302], monitored: true });
    const commandPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/command') && init?.method === 'POST');
    expect(JSON.parse(commandPost![1]!.body as string)).toEqual({ name: 'SeasonSearch', seriesId: 10, seasonNumber: 3 });
  });

  it('requestSeries with season on an existing series monitors and searches without POSTing /api/v3/series', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([
          { id: 10, tvdbId: 75897, title: 'South Park', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] },
        ]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (url.includes('/api/v3/episode?seriesId=10&seasonNumber=2')) return jsonResponse([{ id: 201 }]);
      if (init?.method === 'PUT' && url.endsWith('/api/v3/episode/monitor')) return jsonResponse([{ id: 201 }]);
      if (init?.method === 'POST' && url.endsWith('/api/v3/command')) return jsonResponse({ id: 55 }, 201);
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    const res = await client.requestSeries(75897, new AbortController().signal, 2);
    expect(res).toEqual({ added: false, title: 'South Park', tvdbId: 75897, season: 2 });
    expect(fetchMock.mock.calls.some(([u, init]) => String(u).endsWith('/api/v3/series') && init?.method === 'POST')).toBe(false);
    const commandPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/command') && init?.method === 'POST');
    expect(JSON.parse(commandPost![1]!.body as string)).toEqual({ name: 'SeasonSearch', seriesId: 10, seasonNumber: 2 });
  });

  it('requestSeries rejects a nonexistent season when seasons metadata is present', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([{ tvdbId: 75897, title: 'South Park', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] }]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      return jsonResponse([{ path: '/tv' }]);
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    await expect(client.requestSeries(75897, new AbortController().signal, 99)).rejects.toThrow(/temporada 99 no existe/);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('MediaRequestArgs validates optional episodes array cleanly', async () => {
    async function argErrors(raw: Record<string, unknown>): Promise<string[]> {
      const errors = await validate(plainToInstance(MediaRequestArgs, raw), {
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: false,
      });
      return errors.map((e) => e.property);
    }

    expect(await argErrors({ kind: 'series', externalId: 123, season: 2, episodes: [1, 2, 3] })).toEqual([]);
    expect(await argErrors({ kind: 'series', externalId: 123, season: 2 })).toEqual([]);
    expect(await argErrors({ kind: 'series', externalId: 123, season: 2, episodes: [] })).toEqual(['episodes']);
    expect(await argErrors({ kind: 'series', externalId: 123, season: 2, episodes: [0, 2] })).toEqual(['episodes']);
    expect(await argErrors({ kind: 'series', externalId: 123, season: 2, episodes: [1.5] })).toEqual(['episodes']);
    expect(await argErrors({ kind: 'movie', externalId: 123, audioProfile: 'dual' })).toEqual([]);
    expect(await argErrors({ kind: 'series', externalId: 123, audioProfile: 'latino' })).toEqual([]);
    expect(await argErrors({ kind: 'movie', externalId: 123, audioProfile: 'castellano' })).toEqual(['audioProfile']);
  });

  describe('automatic quality profile selection', () => {
    const profileConfig = {
      media: {
        radarr: {
          baseUrl: 'http://127.0.0.1:7878',
          apiKey: 'radarr-key',
          defaultQualityProfile: 'Peliculas - Dual (Latino + Ingles)',
          animationQualityProfile: 'Peliculas Animadas - Espanol Latino',
        },
        sonarr: {
          baseUrl: 'http://127.0.0.1:8989',
          apiKey: 'sonarr-key',
          defaultQualityProfile: 'Series - Dual (Latino + Ingles)',
          animationQualityProfile: 'Dibujos Animados - Espanol Latino',
        },
        jellyfin: null,
        samsungTvEntityId: 'media_player.samsung_tv',
        webhookSecret: '0123456789abcdef',
      },
    };

    const radarrProfiles = [
      { id: 1, name: 'Any' },
      { id: 10, name: 'Peliculas - Dual (Latino + Ingles)' },
      { id: 11, name: 'Peliculas Animadas - Espanol Latino' },
    ];
    const sonarrProfiles = [
      { id: 1, name: 'Any' },
      { id: 20, name: 'Series - Dual (Latino + Ingles)' },
      { id: 21, name: 'Dibujos Animados - Espanol Latino' },
    ];

    it('requestMovie selects dual profile for live-action and latino profile for Animation movies', async () => {
      let movieGenre = ['Action', 'Sci-Fi'];
      const posted: Record<string, unknown>[] = [];
      const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/v3/movie/lookup/tmdb')) {
          return jsonResponse({ tmdbId: 603, title: 'Sample Movie', genres: movieGenre });
        }
        if (url.includes('/api/v3/qualityprofile')) return jsonResponse(radarrProfiles);
        if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/movies' }]);
        if (init?.method === 'POST' && url.endsWith('/api/v3/movie')) {
          posted.push(JSON.parse(init.body as string) as Record<string, unknown>);
          return jsonResponse({}, 201);
        }
        return jsonResponse({});
      });
      const client = new MediaClient(profileConfig as never, fetchMock as never);

      const liveRes = await client.requestMovie(603, new AbortController().signal);
      expect(liveRes).toMatchObject({ qualityProfile: 'Peliculas - Dual (Latino + Ingles)' });
      expect(posted[0]).toMatchObject({ qualityProfileId: 10 });

      movieGenre = ['Animation', 'Family'];
      const animRes = await client.requestMovie(603, new AbortController().signal);
      expect(animRes).toMatchObject({ qualityProfile: 'Peliculas Animadas - Espanol Latino' });
      expect(posted[1]).toMatchObject({ qualityProfileId: 11 });

      const overrideRes = await client.requestMovie(603, new AbortController().signal, 'dual');
      expect(overrideRes).toMatchObject({ qualityProfile: 'Peliculas - Dual (Latino + Ingles)' });
      expect(posted[2]).toMatchObject({ qualityProfileId: 10 });

      movieGenre = ['Drama'];
      const latinoOverride = await client.requestMovie(603, new AbortController().signal, 'latino');
      expect(latinoOverride).toMatchObject({ qualityProfile: 'Peliculas Animadas - Espanol Latino' });
      expect(posted[3]).toMatchObject({ qualityProfileId: 11 });
    });

    it('requestSeries selects dual profile for standard series and latino for Animation or anime', async () => {
      let lookupItem: Record<string, unknown> = {
        tvdbId: 100,
        title: 'Normal Show',
        genres: ['Drama'],
        seriesType: 'standard',
      };
      const posted: Record<string, unknown>[] = [];
      const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/v3/series/lookup')) return jsonResponse([lookupItem]);
        if (url.includes('/api/v3/qualityprofile')) return jsonResponse(sonarrProfiles);
        if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
        if (init?.method === 'POST' && url.endsWith('/api/v3/series')) {
          posted.push(JSON.parse(init.body as string) as Record<string, unknown>);
          return jsonResponse({ id: 50, tvdbId: 100, title: String(lookupItem.title) }, 201);
        }
        return jsonResponse({});
      });
      const client = new MediaClient(profileConfig as never, fetchMock as never);

      const normalRes = await client.requestSeries(100, new AbortController().signal);
      expect(normalRes).toMatchObject({ qualityProfile: 'Series - Dual (Latino + Ingles)' });
      expect(posted[0]).toMatchObject({ qualityProfileId: 20 });

      lookupItem = { tvdbId: 101, title: 'Cartoon Show', genres: ['Animation', 'Comedy'], seriesType: 'standard' };
      const cartoonRes = await client.requestSeries(101, new AbortController().signal);
      expect(cartoonRes).toMatchObject({ qualityProfile: 'Dibujos Animados - Espanol Latino' });
      expect(posted[1]).toMatchObject({ qualityProfileId: 21 });

      lookupItem = { tvdbId: 102, title: 'Anime Show', genres: ['Action'], seriesType: 'anime' };
      const animeRes = await client.requestSeries(102, new AbortController().signal);
      expect(animeRes).toMatchObject({ qualityProfile: 'Dibujos Animados - Espanol Latino' });
      expect(posted[2]).toMatchObject({ qualityProfileId: 21 });

      const overrideRes = await client.requestSeries(102, new AbortController().signal, undefined, undefined, 'dual');
      expect(overrideRes).toMatchObject({ qualityProfile: 'Series - Dual (Latino + Ingles)' });
      expect(posted[3]).toMatchObject({ qualityProfileId: 20 });
    });

    it('throws a clear ToolError when a configured quality profile does not exist', async () => {
      const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
        if (url.includes('/api/v3/movie/lookup/tmdb')) return jsonResponse({ tmdbId: 603, title: 'The Matrix' });
        if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1, name: 'HD-1080p' }]);
        return jsonResponse([{ path: '/movies' }]);
      });
      const client = new MediaClient(profileConfig as never, fetchMock as never);

      await expect(client.requestMovie(603, new AbortController().signal)).rejects.toMatchObject({
        code: 'execution_failed',
        message: expect.stringContaining('Peliculas - Dual (Latino + Ingles)'),
      });
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    });
  });

  it('requestSeries with season 2 and specific episodes adds unmonitored, monitors only those episodes, and runs EpisodeSearch', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([
          { tvdbId: 403294, title: 'From', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }, { seasonNumber: 3 }] },
        ]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (init?.method === 'POST' && url.endsWith('/api/v3/series')) return jsonResponse({ id: 20, tvdbId: 403294, title: 'From' }, 201);
      if (url.includes('/api/v3/episode?seriesId=20&seasonNumber=2')) {
        return jsonResponse([
          { id: 201, episodeNumber: 1 },
          { id: 202, episodeNumber: 2 },
          { id: 203, episodeNumber: 3 },
          { id: 204, episodeNumber: 4 },
          { id: 205, episodeNumber: 5 },
        ]);
      }
      if (init?.method === 'PUT' && url.endsWith('/api/v3/episode/monitor')) return new Response(null, { status: 204 });
      if (init?.method === 'POST' && url.endsWith('/api/v3/command')) return jsonResponse({ id: 101 }, 201);
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    const res = await client.requestSeries(403294, new AbortController().signal, 2, [3, 1, 2, 1]);
    expect(res).toEqual({ added: true, title: 'From', tvdbId: 403294, season: 2, episodes: [1, 2, 3] });

    const seriesPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/series') && init?.method === 'POST');
    expect(JSON.parse(seriesPost![1]!.body as string).addOptions).toEqual({
      monitor: 'none',
      searchForMissingEpisodes: false,
    });
    const monitorPut = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/episode/monitor') && init?.method === 'PUT');
    expect(JSON.parse(monitorPut![1]!.body as string)).toEqual({ episodeIds: [201, 202, 203], monitored: true });
    const commandPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/command') && init?.method === 'POST');
    expect(JSON.parse(commandPost![1]!.body as string)).toEqual({ name: 'EpisodeSearch', episodeIds: [201, 202, 203] });
  });

  it('requestSeries with season 1 (or omitted) and episodes skips firstSeason fast-path and runs EpisodeSearch', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([{ tvdbId: 403294, title: 'From', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] }]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (init?.method === 'POST' && url.endsWith('/api/v3/series')) return jsonResponse({ id: 20, tvdbId: 403294, title: 'From' }, 201);
      if (url.includes('/api/v3/episode?seriesId=20&seasonNumber=1')) {
        return jsonResponse([
          { id: 101, episodeNumber: 1 },
          { id: 102, episodeNumber: 2 },
          { id: 103, episodeNumber: 3 },
        ]);
      }
      if (init?.method === 'PUT' && url.endsWith('/api/v3/episode/monitor')) return new Response(null, { status: 204 });
      if (init?.method === 'POST' && url.endsWith('/api/v3/command')) return jsonResponse({ id: 102 }, 201);
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    const res = await client.requestSeries(403294, new AbortController().signal, undefined, [1, 2]);
    expect(res).toEqual({ added: true, title: 'From', tvdbId: 403294, season: 1, episodes: [1, 2] });
    const seriesPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/series') && init?.method === 'POST');
    expect(JSON.parse(seriesPost![1]!.body as string).addOptions).toEqual({
      monitor: 'none',
      searchForMissingEpisodes: false,
    });
    const commandPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/command') && init?.method === 'POST');
    expect(JSON.parse(commandPost![1]!.body as string)).toEqual({ name: 'EpisodeSearch', episodeIds: [101, 102] });
  });

  it('requestSeries with episodes on an existing series reports missingEpisodes and skips POST /api/v3/series', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([{ id: 20, tvdbId: 403294, title: 'From', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] }]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (url.includes('/api/v3/episode?seriesId=20&seasonNumber=2')) {
        return jsonResponse([
          { id: 201, episodeNumber: 1 },
          { id: 202, episodeNumber: 2 },
        ]);
      }
      if (init?.method === 'PUT' && url.endsWith('/api/v3/episode/monitor')) return jsonResponse([]);
      if (init?.method === 'POST' && url.endsWith('/api/v3/command')) return jsonResponse({ id: 103 }, 201);
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    const res = await client.requestSeries(403294, new AbortController().signal, 2, [1, 2, 99]);
    expect(res).toEqual({
      added: false,
      title: 'From',
      tvdbId: 403294,
      season: 2,
      episodes: [1, 2],
      missingEpisodes: [99],
    });
    expect(fetchMock.mock.calls.some(([u, init]) => String(u).endsWith('/api/v3/series') && init?.method === 'POST')).toBe(false);
    const commandPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/command') && init?.method === 'POST');
    expect(JSON.parse(commandPost![1]!.body as string)).toEqual({ name: 'EpisodeSearch', episodeIds: [201, 202] });
  });

  it('requestSeries rejects when none of the requested episodes exist (no monitor PUT or search command)', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([{ id: 20, tvdbId: 403294, title: 'From', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] }]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (url.includes('/api/v3/episode?seriesId=20&seasonNumber=2')) {
        return jsonResponse([{ id: 201, episodeNumber: 1 }]);
      }
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    await expect(client.requestSeries(403294, new AbortController().signal, 2, [50, 51])).rejects.toThrow(
      /No se encontraron los episodios solicitados/,
    );
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT' || init?.method === 'POST')).toBe(false);
  });

  it('requestSeries polls /api/v3/episode after creating a new series until Sonarr populates episodes', async () => {
    let episodeCalls = 0;
    const sleepMock = vi.fn(async () => undefined);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([
          { tvdbId: 401003, title: 'FROM', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] },
        ]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (init?.method === 'POST' && url.endsWith('/api/v3/series')) return jsonResponse({ id: 2, tvdbId: 401003, title: 'FROM' }, 201);
      if (url.includes('/api/v3/episode?seriesId=2&seasonNumber=2')) {
        episodeCalls++;
        if (episodeCalls <= 2) return jsonResponse([]);
        return jsonResponse([
          { id: 201, episodeNumber: 1 },
          { id: 202, episodeNumber: 2 },
          { id: 203, episodeNumber: 3 },
          { id: 204, episodeNumber: 4 },
        ]);
      }
      if (init?.method === 'PUT' && url.endsWith('/api/v3/episode/monitor')) return new Response(null, { status: 204 });
      if (init?.method === 'POST' && url.endsWith('/api/v3/command')) return jsonResponse({ id: 500 }, 201);
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never, sleepMock);

    const res = await client.requestSeries(401003, new AbortController().signal, 2, [1, 2, 3]);
    expect(res).toEqual({ added: true, title: 'FROM', tvdbId: 401003, season: 2, episodes: [1, 2, 3] });
    expect(episodeCalls).toBe(3);
    expect(sleepMock).toHaveBeenCalledTimes(2);
    const commandPost = fetchMock.mock.calls.find(([u, init]) => String(u).endsWith('/api/v3/command') && init?.method === 'POST');
    expect(JSON.parse(commandPost![1]!.body as string)).toEqual({ name: 'EpisodeSearch', episodeIds: [201, 202, 203] });
  });

  it('requestSeries does not poll /api/v3/episode for an already-existing series', async () => {
    const sleepMock = vi.fn(async () => undefined);
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([{ id: 2, tvdbId: 401003, title: 'FROM', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] }]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (url.includes('/api/v3/episode?seriesId=2&seasonNumber=2')) return jsonResponse([]);
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never, sleepMock);

    await expect(client.requestSeries(401003, new AbortController().signal, 2, [1, 2])).rejects.toThrow(
      /No se encontraron los episodios solicitados/,
    );
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it('requestSeries stops polling immediately when AbortSignal fires', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v3/series/lookup')) {
        return jsonResponse([{ tvdbId: 401003, title: 'FROM', seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] }]);
      }
      if (url.includes('/api/v3/qualityprofile')) return jsonResponse([{ id: 1 }]);
      if (url.includes('/api/v3/rootfolder')) return jsonResponse([{ path: '/tv' }]);
      if (init?.method === 'POST' && url.endsWith('/api/v3/series')) return jsonResponse({ id: 2, tvdbId: 401003, title: 'FROM' }, 201);
      if (url.includes('/api/v3/episode?seriesId=2&seasonNumber=2')) {
        controller.abort();
        return jsonResponse([]);
      }
      return jsonResponse({});
    });
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    await expect(client.requestSeries(401003, controller.signal, 2, [1, 2])).rejects.toMatchObject({
      code: 'execution_failed',
      message: expect.stringContaining('Tiempo de espera agotado'),
    });
  });

  it('searchSeries includes seasonCount for non-special seasons', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse([{ tvdbId: 75897, title: 'South Park', year: 1997, seasons: [{ seasonNumber: 0 }, { seasonNumber: 1 }, { seasonNumber: 2 }] }]),
    );
    const client = new MediaClient(fakeConfig as never, fetchMock as never);

    const hits = await client.searchSeries('South Park', new AbortController().signal);
    expect(hits[0]).toMatchObject({ kind: 'series', externalId: 75897, seasonCount: 2 });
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
      { source: 'sonarr', queueId: null, title: 'Dark S01E01', status: 'downloading', progressPercent: 50, timeleft: null },
    ]);
    expect(res.unavailable).toEqual([{ source: 'radarr', reason: expect.stringContaining('No se pudo conectar') }]);
  });

  it('media.status exposes numeric queueId from Radarr and Sonarr records', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('http://127.0.0.1:7878')) {
        return jsonResponse({ records: [{ id: 10, title: 'Inception', status: 'downloading', size: 100, sizeleft: 25, timeleft: '00:10:00' }] });
      }
      return jsonResponse({ records: [{ id: 42, title: 'The Simpsons S01E01', status: 'queued', size: 200, sizeleft: 200 }] });
    });
    const tool = new MediaStatusTool(new MediaClient(fakeConfig as never, fetchMock as never));

    const res = await tool.execute({}, { user: USER, invocationId: 'inv-status', signal: new AbortController().signal });
    expect(res.activeCount).toBe(2);
    expect(res.queue).toEqual([
      { source: 'radarr', queueId: 10, title: 'Inception', status: 'downloading', progressPercent: 75, timeleft: '00:10:00' },
      { source: 'sonarr', queueId: 42, title: 'The Simpsons S01E01', status: 'queued', progressPercent: 0, timeleft: null },
    ]);
  });

  it('media.cancel_download is L1 admin-only and cancels via DELETE with redirect:error', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/v3/queue/42')) return new Response('', { status: 200 });
      return new Response(null, { status: 204 });
    });
    const tool = new MediaCancelDownloadTool(new MediaClient(fakeConfig as never, fetchMock as never));
    expect(tool.riskLevel).toBe('L1');
    expect(tool.requiredRoles).toEqual(['admin']);
    expect(tool.personal).toBe(true);

    const res = await tool.execute(
      { service: 'sonarr', queueIds: [42, 42, 43] },
      { user: USER, invocationId: 'inv-cancel', signal: new AbortController().signal },
    );
    expect(res).toEqual({
      service: 'sonarr',
      cancelledIds: [42, 43],
      failed: [],
      removeFromClient: true,
      blocklist: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://127.0.0.1:8989/api/v3/queue/42?removeFromClient=true&blocklist=false',
      expect.objectContaining({
        method: 'DELETE',
        redirect: 'error',
        headers: expect.objectContaining({ 'X-Api-Key': 'sonarr-key' }),
      }),
    );
  });

  it('media.cancel_download reports partial failures and throws when all fail', async () => {
    const partialFetch = vi.fn(async (url: string) => {
      if (url.includes('/queue/1?')) return new Response(null, { status: 204 });
      return new Response('not found', { status: 404 });
    });
    const partialTool = new MediaCancelDownloadTool(new MediaClient(fakeConfig as never, partialFetch as never));
    const partialRes = await partialTool.execute(
      { service: 'radarr', queueIds: [1, 2], removeFromClient: false, blocklist: true },
      { user: USER, invocationId: 'inv-p', signal: new AbortController().signal },
    );
    expect(partialRes.cancelledIds).toEqual([1]);
    expect(partialRes.failed).toEqual([{ queueId: 2, reason: expect.stringContaining('404') }]);
    expect(partialRes.removeFromClient).toBe(false);
    expect(partialRes.blocklist).toBe(true);

    const allFailFetch = vi.fn(async () => new Response('boom', { status: 500 }));
    const allFailTool = new MediaCancelDownloadTool(new MediaClient(fakeConfig as never, allFailFetch as never));
    await expect(
      allFailTool.execute(
        { service: 'sonarr', queueIds: [9] },
        { user: USER, invocationId: 'inv-f', signal: new AbortController().signal },
      ),
    ).rejects.toMatchObject({ code: 'execution_failed' });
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
