import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

export type MediaAudioProfile = 'dual' | 'latino';

export interface MediaSearchHit {
  kind: 'movie' | 'series';
  externalId: number;
  title: string;
  year: number | null;
  overview: string;
  alreadyInLibrary: boolean;
  seasonCount?: number;
}

export interface MediaQueueItem {
  source: 'radarr' | 'sonarr';
  queueId: number | null;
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
  genres?: string[];
}

interface RawSonarrSeries {
  tvdbId: number;
  title: string;
  year?: number;
  overview?: string;
  id?: number;
  genres?: string[];
  seriesType?: string;
  seasons?: { seasonNumber: number; monitored?: boolean }[];
}

interface RawSonarrEpisode {
  id: number;
  episodeNumber?: number;
}

interface RawArrQueueResponse {
  records?: {
    id?: number;
    title?: string;
    status?: string;
    size?: number;
    sizeleft?: number;
    timeleft?: string;
  }[];
}

interface RawArrProfile {
  id: number;
  name?: string;
}

interface RawArrRootFolder {
  path: string;
}

type ArrServiceName = 'Radarr' | 'Sonarr';
type MediaServiceName = ArrServiceName | 'Jellyfin';

interface ArrService {
  name: ArrServiceName;
  baseUrl: string;
  apiKey: string;
  defaultQualityProfile?: string | null;
  animationQualityProfile?: string | null;
}

function isAnimatedContent(genres?: string[], seriesType?: string): boolean {
  if (seriesType?.toLowerCase() === 'anime') return true;
  if (!Array.isArray(genres)) return false;
  return genres.some((genre) => {
    const normalized = genre.trim().toLowerCase();
    return normalized === 'animation' || normalized === 'anime';
  });
}

function selectQualityProfile(
  profiles: RawArrProfile[],
  svc: ArrService,
  isAnimation: boolean,
  audioProfile?: MediaAudioProfile,
): RawArrProfile {
  const mode: MediaAudioProfile = audioProfile ?? (isAnimation ? 'latino' : 'dual');
  const desired =
    mode === 'latino'
      ? svc.animationQualityProfile?.trim() || svc.defaultQualityProfile?.trim() || null
      : svc.defaultQualityProfile?.trim() || null;

  if (desired) {
    const match = profiles.find((p) => p.name?.trim().toLowerCase() === desired.toLowerCase());
    if (!match) {
      throw new ToolError('execution_failed', `No se encontró el perfil de calidad "${desired}" en ${svc.name}.`);
    }
    return match;
  }

  return profiles[0]!;
}

/** Upper bound for any Radarr/Sonarr/Jellyfin response body (lookups are a few hundred KB at most). */
export const MEDIA_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const OVERVIEW_MAX_LENGTH = 220;
const EPISODE_POLL_MAX_ATTEMPTS = 20;
const EPISODE_POLL_DELAY_MS = 500;
const EPISODE_POLL_ABORT_MESSAGE = 'Tiempo de espera agotado al esperar episodios de Sonarr.';

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new ToolError('execution_failed', EPISODE_POLL_ABORT_MESSAGE));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ToolError('execution_failed', EPISODE_POLL_ABORT_MESSAGE));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Overviews are third-party text (TMDB/TVDB) that reaches the model: control characters are
 * replaced so they cannot fake message boundaries or hide content.
 */
// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

function sanitizeOverview(overview: string | undefined): string {
  return (overview ?? '').replace(CONTROL_CHARS, ' ').slice(0, OVERVIEW_MAX_LENGTH);
}

/**
 * Reads and parses a JSON body, aborting once it exceeds MEDIA_MAX_RESPONSE_BYTES (declared
 * Content-Length or actual streamed bytes), so a misbehaving upstream cannot exhaust memory.
 */
async function readTextCapped(res: Response, service: MediaServiceName): Promise<string> {
  const tooLarge = () => new ToolError('execution_failed', `Respuesta demasiado grande de ${service}.`);
  const declared = Number(res.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > MEDIA_MAX_RESPONSE_BYTES) {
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
    if (total > MEDIA_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJsonCapped<T>(res: Response, service: MediaServiceName): Promise<T> {
  const text = await readTextCapped(res, service);
  return JSON.parse(text) as T;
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
    private readonly sleepFn: (ms: number, signal: AbortSignal) => Promise<void> = abortableSleep,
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
        headers: { Authorization: `MediaBrowser Token="${jf.apiKey}"`, accept: 'application/json' },
        // Never follow redirects: the API key header must not be forwarded to another host.
        redirect: 'error',
        signal,
      });
    } catch {
      return [];
    }
    if (!res.ok) return [];
    let body: { Items?: { Id?: string; Name?: string; Type?: string; ProductionYear?: number }[] };
    try {
      body = await readJsonCapped(res, 'Jellyfin');
    } catch {
      // Library search is best effort (oversize or malformed body): the catalog still answers.
      return [];
    }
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
      overview: sanitizeOverview(m.overview),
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
      overview: sanitizeOverview(s.overview),
      alreadyInLibrary: Boolean(s.id && s.id > 0),
      ...(Array.isArray(s.seasons)
        ? { seasonCount: s.seasons.filter((se) => se.seasonNumber > 0).length }
        : {}),
    }));
  }

  async requestMovie(
    tmdbId: number,
    signal: AbortSignal,
    audioProfile?: MediaAudioProfile,
  ): Promise<{ added: true; title: string; tmdbId: number; qualityProfile?: string }> {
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

    const selectedProfile = selectQualityProfile(profiles, radarr, isAnimatedContent(lookup.genres), audioProfile);

    await this.arrJson<unknown>(
      radarr,
      '/api/v3/movie',
      {
        method: 'POST',
        body: JSON.stringify({
          title: lookup.title,
          tmdbId: lookup.tmdbId,
          qualityProfileId: selectedProfile.id,
          rootFolderPath: roots[0].path,
          monitored: true,
          addOptions: { searchForMovie: true },
        }),
      },
      signal,
      ADD_REJECTED_MESSAGE,
    );
    return {
      added: true,
      title: lookup.title,
      tmdbId: lookup.tmdbId,
      ...(selectedProfile.name ? { qualityProfile: selectedProfile.name } : {}),
    };
  }

  async requestSeries(
    tvdbId: number,
    signal: AbortSignal,
    season?: number,
    episodes?: number[],
    audioProfile?: MediaAudioProfile,
  ): Promise<{
    added: boolean;
    title: string;
    tvdbId: number;
    season: number;
    episodes?: number[];
    missingEpisodes?: number[];
    qualityProfile?: string;
  }> {
    const requestedEpisodes =
      episodes && episodes.length > 0
        ? [...new Set(episodes.filter((n) => Number.isInteger(n) && n >= 1))].sort((a, b) => a - b)
        : undefined;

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
    if (
      season !== undefined &&
      Array.isArray(series.seasons) &&
      !series.seasons.some((s) => s.seasonNumber === season)
    ) {
      throw new ToolError('execution_failed', `La temporada ${season} no existe para "${series.title}".`);
    }
    if (series.id && series.id > 0) {
      if (season === undefined && !requestedEpisodes) {
        throw new ToolError('execution_failed', `"${series.title}" ya está en la biblioteca de Sonarr; no se agregó de nuevo.`);
      }
      const targetSeason = season ?? 1;
      const epResult = await this.monitorAndSearchSeason(
        sonarr,
        series.id,
        targetSeason,
        signal,
        requestedEpisodes,
        false,
      );
      return { added: false, title: series.title, tvdbId: series.tvdbId, season: targetSeason, ...epResult };
    }

    const selectedProfile = selectQualityProfile(
      profiles,
      sonarr,
      isAnimatedContent(series.genres, series.seriesType),
      audioProfile,
    );

    const targetSeason = season ?? 1;
    const useFastFirstSeasonAdd = targetSeason === 1 && !requestedEpisodes;
    const created = await this.arrJson<RawSonarrSeries>(
      sonarr,
      '/api/v3/series',
      {
        method: 'POST',
        body: JSON.stringify({
          title: series.title,
          tvdbId: series.tvdbId,
          qualityProfileId: selectedProfile.id,
          rootFolderPath: roots[0].path,
          monitored: true,
          seasonFolder: true,
          addOptions: useFastFirstSeasonAdd
            ? { monitor: 'firstSeason', searchForMissingEpisodes: true }
            : { monitor: 'none', searchForMissingEpisodes: false },
        }),
      },
      signal,
      ADD_REJECTED_MESSAGE,
    );
    let epResult: { episodes?: number[]; missingEpisodes?: number[] } = {};
    if (!useFastFirstSeasonAdd) {
      if (!created?.id || created.id <= 0) {
        throw new ToolError('execution_failed', `Sonarr no devolvió un ID válido al agregar "${series.title}".`);
      }
      epResult = await this.monitorAndSearchSeason(
        sonarr,
        created.id,
        targetSeason,
        signal,
        requestedEpisodes,
        true,
      );
    }
    return {
      added: true,
      title: series.title,
      tvdbId: series.tvdbId,
      season: targetSeason,
      ...epResult,
      ...(selectedProfile.name ? { qualityProfile: selectedProfile.name } : {}),
    };
  }

  private async fetchSeasonEpisodes(
    sonarr: ArrService,
    seriesId: number,
    season: number,
    waitForPopulation: boolean,
    signal: AbortSignal,
  ): Promise<RawSonarrEpisode[]> {
    const maxAttempts = waitForPopulation ? EPISODE_POLL_MAX_ATTEMPTS : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const episodes = await this.arrJson<RawSonarrEpisode[]>(
        sonarr,
        `/api/v3/episode?seriesId=${seriesId}&seasonNumber=${season}`,
        { method: 'GET' },
        signal,
      );
      if (episodes.length > 0 || attempt === maxAttempts) {
        return episodes;
      }
      await this.sleepFn(EPISODE_POLL_DELAY_MS, signal);
    }
    return [];
  }

  private async monitorAndSearchSeason(
    sonarr: ArrService,
    seriesId: number,
    season: number,
    signal: AbortSignal,
    requestedEpisodes?: number[],
    waitForPopulation = false,
  ): Promise<{ episodes?: number[]; missingEpisodes?: number[] }> {
    const episodes = await this.fetchSeasonEpisodes(sonarr, seriesId, season, waitForPopulation, signal);

    if (!requestedEpisodes) {
      const episodeIds = episodes.map((e) => e.id).filter((id) => Number.isInteger(id) && id > 0);
      if (episodeIds.length === 0) {
        throw new ToolError('execution_failed', `No se encontraron episodios para la temporada ${season}.`);
      }
      await this.arrJson<unknown>(
        sonarr,
        '/api/v3/episode/monitor',
        {
          method: 'PUT',
          body: JSON.stringify({ episodeIds, monitored: true }),
        },
        signal,
      );
      await this.arrJson<unknown>(
        sonarr,
        '/api/v3/command',
        {
          method: 'POST',
          body: JSON.stringify({ name: 'SeasonSearch', seriesId, seasonNumber: season }),
        },
        signal,
      );
      return {};
    }

    const wanted = new Set(requestedEpisodes);
    const matched = episodes.filter(
      (e) =>
        typeof e.episodeNumber === 'number' &&
        wanted.has(e.episodeNumber) &&
        Number.isInteger(e.id) &&
        e.id > 0,
    );
    if (matched.length === 0) {
      throw new ToolError(
        'execution_failed',
        `No se encontraron los episodios solicitados (${requestedEpisodes.join(', ')}) en la temporada ${season}.`,
      );
    }

    const episodeIds = matched.map((e) => e.id);
    const matchedNumbers = [...new Set(matched.map((e) => e.episodeNumber!))].sort((a, b) => a - b);
    const missingEpisodes = requestedEpisodes.filter((n) => !matchedNumbers.includes(n));

    await this.arrJson<unknown>(
      sonarr,
      '/api/v3/episode/monitor',
      {
        method: 'PUT',
        body: JSON.stringify({ episodeIds, monitored: true }),
      },
      signal,
    );
    await this.arrJson<unknown>(
      sonarr,
      '/api/v3/command',
      {
        method: 'POST',
        body: JSON.stringify({ name: 'EpisodeSearch', episodeIds }),
      },
      signal,
    );
    return {
      episodes: matchedNumbers,
      ...(missingEpisodes.length > 0 ? { missingEpisodes } : {}),
    };
  }

  /**
   * Queue of Radarr and Sonarr. One failing (or unconfigured) service does not fail the whole
   * status: its queue is omitted and the service is listed in `unavailable`.
   */
  async getQueueStatus(signal: AbortSignal): Promise<MediaQueueStatus> {
    const { radarr, sonarr } = this.config.media;
    const sources: { source: MediaQueueItem['source']; svc: ArrService | null }[] = [
      { source: 'radarr', svc: radarr && { ...radarr, name: 'Radarr' } },
      { source: 'sonarr', svc: sonarr && { ...sonarr, name: 'Sonarr' } },
    ];
    const configured = sources.filter(
      (s): s is { source: MediaQueueItem['source']; svc: ArrService } => s.svc !== null,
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

  /**
   * Cancel an active download in Radarr or Sonarr by its queue ID (from `getQueueStatus`).
   */
  async cancelDownload(
    service: 'radarr' | 'sonarr',
    queueId: number,
    options: { removeFromClient?: boolean; blocklist?: boolean },
    signal: AbortSignal,
  ): Promise<{
    cancelled: true;
    service: 'radarr' | 'sonarr';
    queueId: number;
    removeFromClient: boolean;
    blocklist: boolean;
  }> {
    if (!Number.isInteger(queueId) || queueId <= 0) {
      throw new ToolError('invalid_arguments', 'queueId debe ser un entero positivo.');
    }
    const svc = this.requireService(
      service === 'radarr' ? this.config.media.radarr : this.config.media.sonarr,
      service === 'radarr' ? 'Radarr' : 'Sonarr',
    );
    const removeFromClient = options.removeFromClient ?? true;
    const blocklist = options.blocklist ?? false;
    const path = `/api/v3/queue/${queueId}?removeFromClient=${String(removeFromClient)}&blocklist=${String(blocklist)}`;
    await this.arrJson<void>(svc, path, { method: 'DELETE' }, signal);
    return { cancelled: true, service, queueId, removeFromClient, blocklist };
  }

  private requireService(
    svc: {
      baseUrl: string;
      apiKey: string;
      defaultQualityProfile?: string | null;
      animationQualityProfile?: string | null;
    } | null,
    name: ArrServiceName,
  ): ArrService {
    if (!svc) {
      throw new ToolError('execution_failed', `${name} no está configurado todavía.`);
    }
    return { ...svc, name };
  }

  private async arrJson<T>(
    svc: ArrService,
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
        // Never follow redirects: the API key header must not be forwarded to another host.
        redirect: 'error',
        signal,
      });
    } catch {
      // Service name only: URLs (internal hosts) never reach the model or the user.
      throw new ToolError('execution_failed', `No se pudo conectar con ${svc.name}.`);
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
    if (res.status === 204 || res.headers.get('content-length') === '0') {
      return undefined as T;
    }
    if (init.method === 'DELETE') {
      const text = await readTextCapped(res, svc.name);
      if (!text.trim()) {
        return undefined as T;
      }
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new ToolError('execution_failed', `Respuesta inválida de ${svc.name}.`);
      }
    }
    return readJsonCapped<T>(res, svc.name);
  }
}

function mapQueue(source: 'radarr' | 'sonarr', raw: RawArrQueueResponse): MediaQueueItem[] {
  return (raw.records ?? []).map((r) => {
    const size = r.size ?? 0;
    const left = r.sizeleft ?? 0;
    const progressPercent = size > 0 ? Math.max(0, Math.min(100, Math.round(((size - left) / size) * 100))) : 0;
    return {
      source,
      queueId: typeof r.id === 'number' && Number.isInteger(r.id) && r.id > 0 ? r.id : null,
      title: r.title ?? '(Sin título)',
      status: r.status ?? 'unknown',
      progressPercent,
      timeleft: r.timeleft ?? null,
    };
  });
}
