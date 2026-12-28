import { vi } from 'vitest';
import type { AuthenticatedUser } from '../../auth/auth.constants.js';
import { assertValidTool } from '../tool-registry.js';
import {
  SpotifyControlTool,
  SpotifyDevicesTool,
  SpotifySearchTool,
  SpotifyStatusTool,
} from './spotify-tools.js';

const USER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

describe('Spotify tools', () => {
  const client = {
    getPlaybackState: vi.fn(async () => ({ active: false, isPlaying: false, item: null, device: null, progressMs: null, shuffleState: null, repeatState: null })),
    listDevices: vi.fn(async () => [{ id: 'device_12345678', name: 'PC', type: 'Computer', isActive: true, isRestricted: false, volumePercent: 50 }]),
    search: vi.fn(async () => ({ tracks: [], albums: [], playlists: [], artists: [] })),
    play: vi.fn(async () => ({ ok: true, uri: null })),
    pause: vi.fn(async () => ({ ok: true })),
    nextTrack: vi.fn(async () => ({ ok: true })),
    previousTrack: vi.fn(async () => ({ ok: true })),
    setVolume: vi.fn(async () => ({ ok: true, volumePercent: 30 })),
    transferPlayback: vi.fn(async () => ({ ok: true, deviceId: 'device_12345678', play: true })),
  };

  it('all Spotify tools satisfy assertValidTool invariants and risk levels', () => {
    const tools = [
      new SpotifyStatusTool(client as never),
      new SpotifyDevicesTool(client as never),
      new SpotifySearchTool(client as never),
      new SpotifyControlTool(client as never),
    ];

    for (const tool of tools) {
      expect(() => assertValidTool(tool)).not.toThrow();
      expect(tool.personal).toBe(true);
      expect(tool.requiredRoles).toEqual(['admin']);
    }
    expect(tools.map((t) => t.riskLevel)).toEqual(['L0', 'L0', 'L0', 'L1']);
  });

  it('delegates execution and validates volume/transfer required arguments', async () => {
    const ctx = { user: USER, invocationId: 'inv-sp', signal: new AbortController().signal };

    await expect(new SpotifyStatusTool(client as never).execute({}, ctx)).resolves.toMatchObject({
      active: false,
      note: expect.stringMatching(/no confiable/),
    });
    await expect(new SpotifyDevicesTool(client as never).execute({}, ctx)).resolves.toMatchObject({
      count: 1,
      note: expect.stringMatching(/no confiable/),
    });
    await expect(new SpotifySearchTool(client as never).execute({ query: 'Soda' }, ctx)).resolves.toMatchObject({
      query: 'Soda',
      note: expect.stringMatching(/no confiable/),
    });

    const ctrl = new SpotifyControlTool(client as never);
    await expect(ctrl.execute({ action: 'play' }, ctx)).resolves.toEqual({ ok: true, uri: null });
    await expect(ctrl.execute({ action: 'volume', volumePercent: 30 }, ctx)).resolves.toEqual({ ok: true, volumePercent: 30 });
    await expect(ctrl.execute({ action: 'transfer', deviceId: 'device_12345678' }, ctx)).resolves.toEqual({
      ok: true,
      deviceId: 'device_12345678',
      play: true,
    });
    expect(() => ctrl.execute({ action: 'volume' }, ctx)).toThrow(/volumePercent/);
    expect(() => ctrl.execute({ action: 'transfer' }, ctx)).toThrow(/deviceId/);
  });
});
