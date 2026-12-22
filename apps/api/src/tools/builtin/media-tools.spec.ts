import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { MediaClient } from '../../integrations/media/media.client.js';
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
    expect(queue[0]).toMatchObject({ source: 'radarr', title: 'The Matrix (1999)', progressPercent: 75 });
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
