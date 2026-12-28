import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';
const SPOTIFY_MAX_RESPONSE_BYTES = 1 * 1024 * 1024;
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const SPOTIFY_URI_RE = /^spotify:(?:track|album|playlist|artist|episode|show):[A-Za-z0-9]{22}$/;
const SPOTIFY_DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function sanitize(value: string | null | undefined, maxLen = 200): string {
  return (value ?? '').replace(CONTROL_CHARS, ' ').slice(0, maxLen);
}

export type SpotifySearchType = 'track' | 'album' | 'playlist' | 'artist';

export interface SpotifyPlaybackState {
  active: boolean;
  isPlaying: boolean;
  progressMs: number | null;
  shuffleState: boolean | null;
  repeatState: string | null;
  item: {
    kind: string;
    name: string;
    uri: string;
    artists: string[];
    album: string | null;
    durationMs: number | null;
  } | null;
  device: {
    id: string | null;
    name: string;
    type: string;
    volumePercent: number | null;
  } | null;
}

export interface SpotifyDevice {
  id: string | null;
  name: string;
  type: string;
  isActive: boolean;
  isRestricted: boolean;
  volumePercent: number | null;
}

export interface SpotifySearchResult {
  tracks: { name: string; uri: string; artists: string[]; album: string | null; durationMs: number | null }[];
  albums: { name: string; uri: string; artists: string[]; releaseDate: string | null; totalTracks: number | null }[];
  playlists: { name: string; uri: string; owner: string | null; totalTracks: number | null }[];
  artists: { name: string; uri: string; genres: string[] }[];
}

interface RawTokenResponse {
  access_token?: string;
  expires_in?: number;
}

interface RawSpotifyPlayback {
  is_playing?: boolean;
  progress_ms?: number | null;
  shuffle_state?: boolean | null;
  repeat_state?: string | null;
  item?: {
    type?: string;
    name?: string;
    uri?: string;
    duration_ms?: number;
    artists?: { name?: string }[];
    album?: { name?: string };
  } | null;
  device?: {
    id?: string | null;
    name?: string;
    type?: string;
    volume_percent?: number | null;
  } | null;
}

interface RawSpotifyDevice {
  id?: string | null;
  name?: string;
  type?: string;
  is_active?: boolean;
  is_restricted?: boolean;
  volume_percent?: number | null;
}

interface RawSpotifySearch {
  tracks?: {
    items?: ({
      name?: string;
      uri?: string;
      duration_ms?: number;
      artists?: { name?: string }[];
      album?: { name?: string };
    } | null)[];
  };
  albums?: {
    items?: ({
      name?: string;
      uri?: string;
      release_date?: string;
      total_tracks?: number;
      artists?: { name?: string }[];
    } | null)[];
  };
  playlists?: {
    items?: ({
      name?: string;
      uri?: string;
      owner?: { display_name?: string };
      tracks?: { total?: number };
    } | null)[];
  };
  artists?: {
    items?: ({
      name?: string;
      uri?: string;
      genres?: string[];
    } | null)[];
  };
}

function assertDeviceId(deviceId: string | undefined): string | undefined {
  if (deviceId === undefined) return undefined;
  const trimmed = deviceId.trim();
  if (!SPOTIFY_DEVICE_ID_RE.test(trimmed)) {
    throw new ToolError('invalid_arguments', 'deviceId de Spotify inválido.');
  }
  return trimmed;
}

function assertSpotifyUri(uri: string): string {
  const trimmed = uri.trim();
  if (!SPOTIFY_URI_RE.test(trimmed)) {
    throw new ToolError(
      'invalid_arguments',
      'URI de Spotify inválido (formato esperado: spotify:track|album|playlist|artist|episode|show:<22 caracteres>).',
    );
  }
  return trimmed;
}

async function readTextCapped(res: Response): Promise<string> {
  const tooLarge = () => new ToolError('execution_failed', 'Respuesta demasiado grande de Spotify.');
  const declared = Number(res.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > SPOTIFY_MAX_RESPONSE_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return '';

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > SPOTIFY_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * On-demand OAuth2 refresh-token client for the Spotify Web API (ADR-0029).
 * Secrets and access tokens are cached only in memory and never logged or returned in errors.
 */
@Injectable()
export class SpotifyClient {
  private cachedToken: { token: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get isConfigured(): boolean {
    return this.config.spotify !== null;
  }

  async getPlaybackState(signal: AbortSignal): Promise<SpotifyPlaybackState> {
    const raw = await this.request<RawSpotifyPlayback | null>('/me/player', { method: 'GET' }, signal);
    if (!raw || typeof raw !== 'object' || Object.keys(raw).length === 0) {
      return {
        active: false,
        isPlaying: false,
        progressMs: null,
        shuffleState: null,
        repeatState: null,
        item: null,
        device: null,
      };
    }
    return {
      active: true,
      isPlaying: Boolean(raw.is_playing),
      progressMs: typeof raw.progress_ms === 'number' ? raw.progress_ms : null,
      shuffleState: typeof raw.shuffle_state === 'boolean' ? raw.shuffle_state : null,
      repeatState: raw.repeat_state ?? null,
      item: raw.item
        ? {
            kind: raw.item.type ?? 'track',
            name: sanitize(raw.item.name),
            uri: sanitize(raw.item.uri, 120),
            artists: (raw.item.artists ?? []).map((a) => sanitize(a.name, 100)).filter(Boolean),
            album: raw.item.album?.name ? sanitize(raw.item.album.name) : null,
            durationMs: typeof raw.item.duration_ms === 'number' ? raw.item.duration_ms : null,
          }
        : null,
      device: raw.device
        ? {
            id: raw.device.id ?? null,
            name: sanitize(raw.device.name, 120),
            type: sanitize(raw.device.type, 60),
            volumePercent: typeof raw.device.volume_percent === 'number' ? raw.device.volume_percent : null,
          }
        : null,
    };
  }

  async listDevices(signal: AbortSignal): Promise<SpotifyDevice[]> {
    const raw = await this.request<{ devices?: RawSpotifyDevice[] }>('/me/player/devices', { method: 'GET' }, signal);
    return (raw?.devices ?? []).map((d) => ({
      id: d.id ?? null,
      name: sanitize(d.name, 120),
      type: sanitize(d.type, 60),
      isActive: Boolean(d.is_active),
      isRestricted: Boolean(d.is_restricted),
      volumePercent: typeof d.volume_percent === 'number' ? d.volume_percent : null,
    }));
  }

  async search(
    query: string,
    types: SpotifySearchType[],
    limit: number,
    signal: AbortSignal,
  ): Promise<SpotifySearchResult> {
    const trimmed = query.trim();
    if (!trimmed) {
      throw new ToolError('invalid_arguments', 'La búsqueda de Spotify no puede estar vacía.');
    }
    const safeLimit = Math.max(1, Math.min(10, limit));
    const safeTypes: SpotifySearchType[] = types.length > 0 ? [...new Set(types)] : ['track', 'playlist'];
    const params = new URLSearchParams({
      q: trimmed,
      type: safeTypes.join(','),
      limit: String(safeLimit),
    });
    const raw = await this.request<RawSpotifySearch>(`/search?${params.toString()}`, { method: 'GET' }, signal);

    return {
      tracks: (raw?.tracks?.items ?? [])
        .filter((t): t is NonNullable<typeof t> => Boolean(t?.uri))
        .map((t) => ({
          name: sanitize(t.name),
          uri: sanitize(t.uri, 120),
          artists: (t.artists ?? []).map((a) => sanitize(a.name, 100)).filter(Boolean),
          album: t.album?.name ? sanitize(t.album.name) : null,
          durationMs: typeof t.duration_ms === 'number' ? t.duration_ms : null,
        })),
      albums: (raw?.albums?.items ?? [])
        .filter((a): a is NonNullable<typeof a> => Boolean(a?.uri))
        .map((a) => ({
          name: sanitize(a.name),
          uri: sanitize(a.uri, 120),
          artists: (a.artists ?? []).map((ar) => sanitize(ar.name, 100)).filter(Boolean),
          releaseDate: a.release_date ?? null,
          totalTracks: typeof a.total_tracks === 'number' ? a.total_tracks : null,
        })),
      playlists: (raw?.playlists?.items ?? [])
        .filter((p): p is NonNullable<typeof p> => Boolean(p?.uri))
        .map((p) => ({
          name: sanitize(p.name),
          uri: sanitize(p.uri, 120),
          owner: p.owner?.display_name ? sanitize(p.owner.display_name, 100) : null,
          totalTracks: typeof p.tracks?.total === 'number' ? p.tracks.total : null,
        })),
      artists: (raw?.artists?.items ?? [])
        .filter((ar): ar is NonNullable<typeof ar> => Boolean(ar?.uri))
        .map((ar) => ({
          name: sanitize(ar.name),
          uri: sanitize(ar.uri, 120),
          genres: (ar.genres ?? []).slice(0, 5).map((g) => sanitize(g, 60)),
        })),
    };
  }

  async play(options: { uri?: string; deviceId?: string }, signal: AbortSignal): Promise<{ ok: true; uri: string | null }> {
    const deviceId = assertDeviceId(options.deviceId);
    const query = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    let body: string | undefined;
    let safeUri: string | null = null;
    if (options.uri) {
      safeUri = assertSpotifyUri(options.uri);
      const isSingleItem = safeUri.startsWith('spotify:track:') || safeUri.startsWith('spotify:episode:');
      body = JSON.stringify(isSingleItem ? { uris: [safeUri] } : { context_uri: safeUri });
    }
    await this.request<void>(`/me/player/play${query}`, { method: 'PUT', ...(body ? { body } : {}) }, signal);
    return { ok: true, uri: safeUri };
  }

  async pause(deviceId: string | undefined, signal: AbortSignal): Promise<{ ok: true }> {
    const safeDevice = assertDeviceId(deviceId);
    const query = safeDevice ? `?device_id=${encodeURIComponent(safeDevice)}` : '';
    await this.request<void>(`/me/player/pause${query}`, { method: 'PUT' }, signal);
    return { ok: true };
  }

  async nextTrack(deviceId: string | undefined, signal: AbortSignal): Promise<{ ok: true }> {
    const safeDevice = assertDeviceId(deviceId);
    const query = safeDevice ? `?device_id=${encodeURIComponent(safeDevice)}` : '';
    await this.request<void>(`/me/player/next${query}`, { method: 'POST' }, signal);
    return { ok: true };
  }

  async previousTrack(deviceId: string | undefined, signal: AbortSignal): Promise<{ ok: true }> {
    const safeDevice = assertDeviceId(deviceId);
    const query = safeDevice ? `?device_id=${encodeURIComponent(safeDevice)}` : '';
    await this.request<void>(`/me/player/previous${query}`, { method: 'POST' }, signal);
    return { ok: true };
  }

  async setVolume(volumePercent: number, deviceId: string | undefined, signal: AbortSignal): Promise<{ ok: true; volumePercent: number }> {
    if (!Number.isInteger(volumePercent) || volumePercent < 0 || volumePercent > 100) {
      throw new ToolError('invalid_arguments', 'volumePercent debe ser un entero entre 0 y 100.');
    }
    const safeDevice = assertDeviceId(deviceId);
    const params = new URLSearchParams({ volume_percent: String(volumePercent) });
    if (safeDevice) params.set('device_id', safeDevice);
    await this.request<void>(`/me/player/volume?${params.toString()}`, { method: 'PUT' }, signal);
    return { ok: true, volumePercent };
  }

  async transferPlayback(deviceId: string, play: boolean, signal: AbortSignal): Promise<{ ok: true; deviceId: string; play: boolean }> {
    const safeDevice = assertDeviceId(deviceId);
    if (!safeDevice) {
      throw new ToolError('invalid_arguments', 'deviceId es obligatorio para transferir la reproducción.');
    }
    await this.request<void>(
      '/me/player',
      { method: 'PUT', body: JSON.stringify({ device_ids: [safeDevice], play }) },
      signal,
    );
    return { ok: true, deviceId: safeDevice, play };
  }

  private requireConfig() {
    const cfg = this.config.spotify;
    if (!cfg) {
      throw new ToolError(
        'execution_failed',
        'Spotify no está configurado todavía (faltan SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET y SPOTIFY_REFRESH_TOKEN).',
      );
    }
    return cfg;
  }

  private async getAccessToken(signal: AbortSignal): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt) {
      return this.cachedToken.token;
    }
    const cfg = this.requireConfig();
    const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: cfg.refreshToken,
    });
    let res: Response;
    try {
      res = await this.fetchFn(SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: body.toString(),
        redirect: 'error',
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con el servidor de autenticación de Spotify.');
    }
    if (!res.ok) {
      throw new ToolError('execution_failed', `No se pudo renovar el token de Spotify (HTTP ${res.status}).`);
    }
    const text = await readTextCapped(res);
    const parsed = (text.trim() ? JSON.parse(text) : {}) as RawTokenResponse;
    if (!parsed.access_token) {
      throw new ToolError('execution_failed', 'Spotify no devolvió un access_token válido.');
    }
    const expiresInMs = Math.max(60, parsed.expires_in ?? 3600) * 1000;
    this.cachedToken = {
      token: parsed.access_token,
      expiresAt: Date.now() + expiresInMs - TOKEN_REFRESH_MARGIN_MS,
    };
    return parsed.access_token;
  }

  private async request<T>(path: string, init: RequestInit, signal: AbortSignal, retried = false): Promise<T> {
    const token = await this.getAccessToken(signal);
    let res: Response;
    try {
      res = await this.fetchFn(`${SPOTIFY_API_BASE}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(init.body ? { 'content-type': 'application/json' } : {}),
        },
        redirect: 'error',
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con la API de Spotify.');
    }

    if (res.status === 401 && !retried) {
      this.cachedToken = null;
      return this.request<T>(path, init, signal, true);
    }
    if (res.status === 401) {
      throw new ToolError('execution_failed', 'Token de Spotify rechazado o expirado.');
    }
    if (res.status === 403) {
      throw new ToolError('execution_failed', 'Spotify denegó la acción (requiere cuenta Premium o permisos/scopes suficientes).');
    }
    if (res.status === 404) {
      throw new ToolError('execution_failed', 'No se encontró un dispositivo activo de Spotify.');
    }
    if (res.status === 429) {
      throw new ToolError('execution_failed', 'Spotify limitó temporalmente las consultas (HTTP 429).');
    }
    if (!res.ok) {
      throw new ToolError('execution_failed', `Spotify respondió HTTP ${res.status}.`);
    }
    if (res.status === 204 || res.headers.get('content-length') === '0') {
      return null as T;
    }
    const text = await readTextCapped(res);
    if (!text.trim()) {
      return null as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      return null as T;
    }
  }
}
