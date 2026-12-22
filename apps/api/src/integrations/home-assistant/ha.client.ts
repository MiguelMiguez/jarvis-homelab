import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

/** Domains that JARVIS is allowed to mutate at L1 (never lock, alarm_control_panel, shell_command, homeassistant). */
export const HA_WRITABLE_DOMAINS = [
  'light',
  'switch',
  'fan',
  'climate',
  'media_player',
  'scene',
  'script',
] as const;

export type HaWritableDomain = (typeof HA_WRITABLE_DOMAINS)[number];

export interface HaEntityState {
  entityId: string;
  state: string;
  friendlyName: string | null;
  domain: string;
  lastChanged: string | null;
  attributes: Record<string, unknown>;
}

export interface HaCalendarEvent {
  summary: string;
  start: string;
  end: string;
  location?: string;
}

interface RawHaState {
  entity_id: string;
  state: string;
  last_changed?: string;
  attributes?: Record<string, unknown>;
}

interface RawHaCalendarEvent {
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
}

const MAX_LIST_ENTITIES = 60;

/**
 * Home Assistant REST API client (Phase 6, ADR-0009, ADR-0018).
 * Never logs HA_TOKEN; enforces strict domain allowlist on service calls.
 */
@Injectable()
export class HomeAssistantClient {
  constructor(
    private readonly config: AppConfigService,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return this.config.homeAssistant !== null;
  }

  async listEntities(domain: string | undefined, signal: AbortSignal): Promise<HaEntityState[]> {
    const raw = await this.requestJson<RawHaState[]>('/api/states', { method: 'GET' }, signal);
    const filtered = domain ? raw.filter((e) => e.entity_id.startsWith(`${domain}.`)) : raw;
    return filtered.slice(0, MAX_LIST_ENTITIES).map(toEntityState);
  }

  async getState(entityId: string, signal: AbortSignal): Promise<HaEntityState> {
    const raw = await this.requestJson<RawHaState>(
      `/api/states/${encodeURIComponent(entityId)}`,
      { method: 'GET' },
      signal,
    );
    return toEntityState(raw);
  }

  async callService(
    domain: HaWritableDomain,
    service: string,
    entityId: string | undefined,
    data: Record<string, unknown> | undefined,
    signal: AbortSignal,
  ): Promise<{ ok: true; domain: string; service: string; entityId?: string }> {
    if (!HA_WRITABLE_DOMAINS.includes(domain)) {
      throw new ToolError('forbidden', `Dominio de Home Assistant no permitido para escritura: ${domain}`);
    }
    const payload: Record<string, unknown> = { ...data };
    if (entityId) payload.entity_id = entityId;

    await this.requestJson<unknown>(
      `/api/services/${encodeURIComponent(domain)}/${encodeURIComponent(service)}`,
      { method: 'POST', body: JSON.stringify(payload) },
      signal,
    );
    return { ok: true, domain, service, ...(entityId ? { entityId } : {}) };
  }

  async getCalendarEvents(
    entityId: string,
    startIso: string,
    endIso: string,
    signal: AbortSignal,
  ): Promise<HaCalendarEvent[]> {
    if (!entityId.startsWith('calendar.')) {
      throw new ToolError('invalid_arguments', 'entityId debe pertenecer al dominio calendar.*');
    }
    const qs = new URLSearchParams({ start: startIso, end: endIso });
    const raw = await this.requestJson<RawHaCalendarEvent[]>(
      `/api/calendars/${encodeURIComponent(entityId)}?${qs.toString()}`,
      { method: 'GET' },
      signal,
    );
    return raw.slice(0, 30).map((ev) => ({
      summary: ev.summary ?? '(Sin título)',
      start: ev.start?.dateTime ?? ev.start?.date ?? '',
      end: ev.end?.dateTime ?? ev.end?.date ?? '',
      ...(ev.location ? { location: ev.location } : {}),
    }));
  }

  private async requestJson<T>(path: string, init: RequestInit, signal: AbortSignal): Promise<T> {
    const ha = this.config.homeAssistant;
    if (!ha) {
      throw new ToolError('execution_failed', 'Home Assistant no está configurado (HA_BASE_URL / HA_TOKEN).');
    }

    const base = ha.baseUrl.replace(/\/+$/, '');
    let res: Response;
    try {
      res = await this.fetchFn(`${base}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${ha.token}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        signal,
      });
    } catch {
      throw new ToolError('execution_failed', 'No se pudo conectar con Home Assistant.');
    }

    if (res.status === 401 || res.status === 403) {
      throw new ToolError('execution_failed', 'Home Assistant rechazó el token configurado.');
    }
    if (res.status === 404) {
      throw new ToolError('execution_failed', 'Entidad o servicio no encontrado en Home Assistant.');
    }
    if (!res.ok) {
      throw new ToolError('execution_failed', `Home Assistant respondió HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }
}

function toEntityState(raw: RawHaState): HaEntityState {
  const attrs = raw.attributes ?? {};
  const friendlyName = typeof attrs.friendly_name === 'string' ? attrs.friendly_name : null;
  const domain = raw.entity_id.split('.')[0] ?? '';
  // Keep attributes compact so tool results stay well below MAX_TOOL_RESULT_BYTES.
  const compact: Record<string, unknown> = {};
  for (const key of ['unit_of_measurement', 'brightness', 'temperature', 'current_temperature', 'source', 'volume_level', 'media_title']) {
    if (attrs[key] !== undefined) compact[key] = attrs[key];
  }
  return {
    entityId: raw.entity_id,
    state: raw.state,
    friendlyName,
    domain,
    lastChanged: raw.last_changed ?? null,
    attributes: compact,
  };
}
