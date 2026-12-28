import { vi } from 'vitest';
import { SpotifyClient } from './spotify.client.js';

const CLIENT_ID = 'sp-client-id';
const CLIENT_SECRET = 'sp-super-secret-value';
const REFRESH_TOKEN = 'sp-super-refresh-token';
const ACCESS_TOKEN = 'sp-access-token-1';
const TRACK_URI = 'spotify:track:4uLU6hMCjMI75M1A2tKUQC';
const PLAYLIST_URI = 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M';
const DEVICE_ID = 'device_12345678';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('SpotifyClient', () => {
  const configured = {
    spotify: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH_TOKEN },
  };
  const unconfigured = { spotify: null };

  it('fails clearly when Spotify is not configured', async () => {
    const client = new SpotifyClient(unconfigured as never);
    await expect(client.getPlaybackState(new AbortController().signal)).rejects.toThrow(/SPOTIFY_CLIENT_ID/);
  });

  it('refreshes and caches access token, and retries once on 401 without leaking secrets', async () => {
    let tokenCalls = 0;
    let playerCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      if (url === 'https://accounts.spotify.com/api/token') {
        tokenCalls++;
        return jsonResponse({ access_token: `${ACCESS_TOKEN}-${tokenCalls}`, expires_in: 3600 });
      }
      if (url.endsWith('/me/player')) {
        playerCalls++;
        if (playerCalls === 1) return new Response('expired', { status: 401 });
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ devices: [] });
    });

    const client = new SpotifyClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    const state = await client.getPlaybackState(signal);
    expect(state).toEqual({
      active: false,
      isPlaying: false,
      progressMs: null,
      shuffleState: null,
      repeatState: null,
      item: null,
      device: null,
    });
    expect(tokenCalls).toBe(2);
    expect(playerCalls).toBe(2);

    // Subsequent call reuses cached token
    await client.listDevices(signal);
    expect(tokenCalls).toBe(2);
  });

  it('parses active playback state, devices, and search results', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('accounts.spotify.com')) {
        return jsonResponse({ access_token: ACCESS_TOKEN, expires_in: 3600 });
      }
      if (url.endsWith('/me/player')) {
        return jsonResponse({
          is_playing: true,
          progress_ms: 12000,
          shuffle_state: false,
          repeat_state: 'off',
          item: {
            type: 'track',
            name: 'De Música Ligera',
            uri: TRACK_URI,
            duration_ms: 210000,
            artists: [{ name: 'Soda Stereo' }],
            album: { name: 'Canción Animal' },
          },
          device: { id: DEVICE_ID, name: 'Living PC', type: 'Computer', volume_percent: 65 },
        });
      }
      if (url.endsWith('/me/player/devices')) {
        return jsonResponse({
          devices: [{ id: DEVICE_ID, name: 'Living PC', type: 'Computer', is_active: true, is_restricted: false, volume_percent: 65 }],
        });
      }
      if (url.includes('/search?')) {
        return jsonResponse({
          tracks: { items: [{ name: 'De Música Ligera', uri: TRACK_URI, duration_ms: 210000, artists: [{ name: 'Soda Stereo' }] }] },
          playlists: { items: [null, { name: 'Rock AR', uri: PLAYLIST_URI, owner: { display_name: 'Miguel' }, tracks: { total: 40 } }] },
        });
      }
      return jsonResponse({});
    });

    const client = new SpotifyClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    const state = await client.getPlaybackState(signal);
    expect(state.active).toBe(true);
    expect(state.item?.name).toBe('De Música Ligera');
    expect(state.item?.artists).toEqual(['Soda Stereo']);

    const devices = await client.listDevices(signal);
    expect(devices[0]).toMatchObject({ id: DEVICE_ID, isActive: true });

    const search = await client.search('Soda Stereo', ['track', 'playlist'], 5, signal);
    expect(search.tracks).toHaveLength(1);
    expect(search.playlists).toHaveLength(1);
    expect(search.playlists[0]!.name).toBe('Rock AR');
  });

  it('sends proper payloads for play (track vs playlist), pause, next, previous, volume and transfer', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('accounts.spotify.com')) return jsonResponse({ access_token: ACCESS_TOKEN, expires_in: 3600 });
      return new Response(null, { status: 204 });
    });
    const client = new SpotifyClient(configured as never, fetchMock as never);
    const signal = new AbortController().signal;

    await client.play({ uri: TRACK_URI, deviceId: DEVICE_ID }, signal);
    const trackCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(trackCall[1].body))).toEqual({ uris: [TRACK_URI] });

    await client.play({ uri: PLAYLIST_URI }, signal);
    const playlistCall = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
    expect(JSON.parse(String(playlistCall[1].body))).toEqual({ context_uri: PLAYLIST_URI });

    await expect(client.pause(DEVICE_ID, signal)).resolves.toEqual({ ok: true });
    await expect(client.nextTrack(undefined, signal)).resolves.toEqual({ ok: true });
    await expect(client.previousTrack(undefined, signal)).resolves.toEqual({ ok: true });
    await expect(client.setVolume(45, DEVICE_ID, signal)).resolves.toEqual({ ok: true, volumePercent: 45 });
    await expect(client.transferPlayback(DEVICE_ID, true, signal)).resolves.toEqual({ ok: true, deviceId: DEVICE_ID, play: true });
  });

  it('rejects invalid URIs, device IDs, and never leaks secrets on token errors', async () => {
    const tokenFail = vi.fn(async () => new Response(`bad ${CLIENT_SECRET} ${REFRESH_TOKEN}`, { status: 400 }));
    const failClient = new SpotifyClient(configured as never, tokenFail as never);
    const err = await failClient.listDevices(new AbortController().signal).catch((e: unknown) => e);
    expect((err as Error).message).not.toContain(CLIENT_SECRET);
    expect((err as Error).message).not.toContain(REFRESH_TOKEN);

    const okClient = new SpotifyClient(configured as never, vi.fn() as never);
    await expect(okClient.play({ uri: 'https://evil.example/track' }, new AbortController().signal)).rejects.toThrow(/URI/);
    await expect(okClient.pause('../bad', new AbortController().signal)).rejects.toThrow(/deviceId/);
    await expect(okClient.setVolume(120, undefined, new AbortController().signal)).rejects.toThrow(/volumePercent/);
  });
});
