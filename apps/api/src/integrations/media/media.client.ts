import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

export interface MediaSearchHit {
  kind: 'movie' | 'series';
  externalId: number;
  title: string;
  year: number | null;
  overview: string;
  alreadyInLibrary: boolean;
}

export interface MediaQueueItem {
  source: 'radarr' | 'sonarr';
  title: string;
  status: string;
  progressPercent: number;
  timeleft: string | null;
}

export interface MediaQueueUnavailable {
  source: 'radarr' | 'sonarr';
  reason: string;
}

export interface MediaQueueStatus {
  items: MediaQueueItem[];
  /** Configured services whose queue could not be read (partial result). */
  unavailable: MediaQueueUnavailable[];
}

/** Radarr/Sonarr answer 400 to an add when the item already exists or the payload is invalid. */
const ADD_REJECTED_MESSAGE =
  'El servicio *arr rechazó el pedido (HTTP 400): el título ya existe o los datos son inválidos.';

export interface JellyfinItem {
  id: string;
  name: string;
  type: string;
  year: number | null;
}

interface RawRadarrMovie {
  tmdbId: number;
  title: string;
  year?: number;
  overview?: string;
  hasFile?: boolean;
  id?: number;
}

interface RawSonarrSeries {
  tvdbId: number;
  title: string;
  year?: number;
  overview?: string;
  id?: number;
}

interface RawArrQueueResponse {
  records?: {
    title?: string;
    status?: string;
    size?: number;
    sizeleft?: number;
    timeleft?: string;
  }[];
}

interface RawArrProfile {
  id: number;
}

interface RawArrRootFolder {
  path: string;
}

/**
 * Media stack client for Radarr, Sonarr, and Jellyfin (Phase 9, ADR-0018).
 * API keys are sent only in request headers and never logged.
 */
@Injectable()
export class MediaClient {
  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async searchLibrary(query: string, signal: AbortSignal): Promise<JellyfinItem[]> {
    const jf = this.config.media.jellyfin;
    if (!jf) return [];

    const qs = new URLSearchParams({
      searchTerm: query,
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Series',
      Limit: '10',
    });
    const base = jf.baseUrl.replace(/\/+$/, '');
    let res: Response;
    try {
      res = await this.fetchFn(`${base}/Items?${qs.toString()}`, {
        method: 'GET',
        headers: { 'X-Emby-Token': jf.apiKey, accept: 'application/json' },
        signal,
      });
    } catch {
      return [];
    }
    if (!res.ok) return [];
    const body = (await res.json()) as {
      Items?: { Id?: string; Name?: string; Type?: string; ProductionYear?: number }[];
    };
    return (body.Items ?? [])
      .filter((i) => typeof i.Id === 'string' && typeof i.Name === 'string')
      .map((i) => ({
        id: i.Id!,
        name: i.Name!,
        type: i.Type ?? 'Unknown',
        year: i.ProductionYear ?? null,
      }));
  }

  async searchMovies(query: string, signal: AbortSignal): Promise<MediaSearchHit[]> {
    const radarr = this.requireService(this.config.media.radarr, 'Radarr');
    const raw = await this.arrJson<RawRadarrMovie[]>(
      radarr,
      `/api/v3/movie/lookup?${new URLSearchParams({ term: query }).toString()}`,
      { method: 'GET' },
      signal,
    );
    return raw.slice(0, 6).map((m) => ({
      kind: 'movie',
      externalId: m.tmdbId,
      title: m.title,
      year: m.year ?? null,
      overview: (m.overview ?? '').slice(0, 220),
      alreadyInLibrary: Boolean(m.id && m.id > 0),
    }));
  }

  async searchSeries(query: string, signal: AbortSignal): Promise<MediaSearchHit[]> {
    const sonarr = this.requireService(this.config.media.sonarr, 'Sonarr');
    const raw = await this.arrJson<RawSonarrSeries[]>(
      sonarr,
      `/api/v3/series/lookup?${new URLSearchParams({ term: query }).toString()}`,
      { method: 'GET' },
      signal,
    );
    return raw.slice(0, 6).map((s) => ({
      kind: 'series',
      externalId: s.tvdbId,
      title: s.title,
      year: s.year ?? null,
      overview: (s.overview ?? '').slice(0, 220),
      alreadyInLibrary: Boolean(s.id && s.id > 0),
    }));
  }

  async requestMovie(tmdbId: number, signal: AbortSignal): Promise<{ added: true; title: string; tmdbId: number }> {
    const radarr = this.requireService(this.config.media.radarr, 'Radarr');
    const [lookup, profiles, roots] = await Promise.all([
      this.arrJson<RawRadarrMovie>(radarr, `/api/v3/movie/lookup/tmdb?tmdbId=${tmdbId}`, { method: 'GET' }, signal),
      this.arrJson<RawArrProfile[]>(radarr, '/api/v3/qualityprofile', { method: 'GET' }, signal),
      this.arrJson<RawArrRootFolder[]>(radarr, '/api/v3/rootfolder', { method: 'GET' }, signal),
    ]);
    if (!profiles[0] || !roots[0]) {
      throw new ToolError('execution_failed', 'Radarr no tiene quality profile o root folder configurado.');
    }
    if (lookup.id && lookup.id > 0) {
      throw new ToolError('execution_failed', `"${lookup.title}" ya está en la biblioteca de Radarr; no se agregó de nuevo.`);
    }

    await this.arrJson<unknown>(
      radarr,
      '/api/v3/movie',
      {
        method: 'POST',
        body: JSON.stringify({
          title: lookup.title,
          tmdbId: lookup.tmdbId,
          qualityProfileId: profiles[0].id,
          rootFolderPath: roots[0].path,
          monitored: true,
          addOptions: { searchForMovie: true },
        }),
      },
      signal,
      ADD_REJECTED_MESSAGE,
    );
    return { added: true, title: lookup.title, tmdbId: lookup.tmdbId };
  }

  async requestSeries(tvdbId: number, signal: AbortSignal): Promise<{ added: true; title: string; tvdbId: number }> {
    const sonarr = this.requireService(this.config.media.sonarr, 'Sonarr');
    const [lookupList, profiles, roots] = await Promise.all([
      this.arrJson<RawSonarrSeries[]>(sonarr, `/api/v3/series/lookup?term=tvdb:${tvdbId}`, { method: 'GET' }, signal),
      this.arrJson<RawArrProfile[]>(sonarr, '/api/v3/qualityprofile', { method: 'GET' }, signal),
      this.arrJson<RawArrRootFolder[]>(sonarr, '/api/v3/rootfolder', { method: 'GET' }, signal),
    ]);
    const series = lookupList[0];
    if (!series) {
      throw new ToolError('execution_failed', `Serie tvdbId=${tvdbId} no encontrada en Sonarr.`);
    }
    if (!profiles[0] || !roots[0]) {
      throw new ToolError('execution_failed', 'Sonarr no tiene quality profile o root folder configurado.');
    }
    if (series.id && series.id > 0) {
      throw new ToolError('execution_failed', `"${series.title}" ya está en la biblioteca de Sonarr; no se agregó de nuevo.`);
    }

    await this.arrJson<unknown>(
      sonarr,
      '/api/v3/series',
      {
        method: 'POST',
        body: JSON.stringify({
          title: series.title,
          tvdbId: series.tvdbId,
          qualityProfileId: profiles[0].id,
          rootFolderPath: roots[0].path,
          monitored: true,
          seasonFolder: true,
          addOptions: { searchForMissingEpisodes: true },
        }),
      },
      signal,
      ADD_REJECTED_MESSAGE,
    );
    return { added: true, title: series.title, tvdbId: series.tvdbId };
  }

  /**
   * Queue of Radarr and Sonarr. One failing (or unconfigured) service does not fail the whole
   * status: its queue is omitted and the service is listed in `unavailable`.
   */
  async getQueueStatus(signal: AbortSignal): Promise<MediaQueueStatus> {
    const { radarr, sonarr } = this.config.media;
    const sources: { source: MediaQueueItem['source']; svc: { baseUrl: string; apiKey: string } | null }[] = [
      { source: 'radarr', svc: radarr },
      { source: 'sonarr', svc: sonarr },
    ];
    const configured = sources.filter(
      (s): s is { source: MediaQueueItem['source']; svc: { baseUrl: string; apiKey: string } } => s.svc !== null,
    );

    const results = await Promise.allSettled(
      configured.map(async ({ source, svc }) =>
        mapQueue(source, await this.arrJson<RawArrQueueResponse>(svc, '/api/v3/queue?pageSize=20', { method: 'GET' }, signal)),
      ),
    );

    const items: MediaQueueItem[] = [];
    const unavailable: MediaQueueUnavailable[] = [];
    results.forEach((result, i) => {
      const source = configured[i]!.source;
      if (result.status === 'fulfilled') {
        items.push(...result.value);
      } else {
        const reason = result.reason instanceof ToolError ? result.reason.message : 'Error desconocido';
        unavailable.push({ source, reason });
      }
    });
    return { items, unavailable };
  }

  private requireService(svc: { baseUrl: string; apiKey: string } | null, name: string) {
    if (!svc) {
      throw new ToolError('execution_failed', `${name} no está configurado todavía.`);
    }
    return svc;
  }

  private async arrJson<T>(
    svc: { baseUrl: string; apiKey: string },
    path: string,
    init: RequestInit,
    signal: AbortSignal,
    badRequestMessage?: string,
  ): Promise<T> {
    const base = svc.baseUrl.replace(/\/+$/, '');
    let res: Response;
    try {
      res = await this.fetchFn(`${base}${path}`, {
        ...init,
        headers: {
          'X-Api-Key': svc.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', `No se pudo conectar con ${base}.`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new ToolError('execution_failed', 'API key rechazada por el servicio *arr.');
    }
    if (res.status === 400 && badRequestMessage) {
      throw new ToolError('execution_failed', badRequestMessage);
    }
    if (!res.ok) {
      throw new ToolError('execution_failed', `Servicio *arr respondió HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }
}

function mapQueue(source: 'radarr' | 'sonarr', raw: RawArrQueueResponse): MediaQueueItem[] {
  return (raw.records ?? []).map((r) => {
    const size = r.size ?? 0;
    const left = r.sizeleft ?? 0;
    const progressPercent = size > 0 ? Math.max(0, Math.min(100, Math.round(((size - left) / size) * 100))) : 0;
    return {
      source,
      title: r.title ?? '(Sin título)',
      status: r.status ?? 'unknown',
      progressPercent,
      timeleft: r.timeleft ?? null,
    };
  });
}
