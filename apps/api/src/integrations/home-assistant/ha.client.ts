import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import { ToolError } from '../../tools/tool-error.js';

/**
 * Services JARVIS may call at L1, per domain. Never lock, alarm_control_panel, shell_command,
 * homeassistant or script: scripts can do anything (unlock doors, disarm alarms), so they are only
 * reachable through the L2 `home.run_script` tool (human approval), never through this map.
 */
export const HA_SERVICE_ALLOWLIST = {
  light: ['turn_on', 'turn_off', 'toggle'],
  switch: ['turn_on', 'turn_off', 'toggle'],
  fan: ['turn_on', 'turn_off', 'toggle', 'set_percentage'],
  climate: ['set_temperature', 'set_hvac_mode', 'turn_on', 'turn_off'],
  media_player: [
    'turn_on',
    'turn_off',
    'volume_set',
    'volume_mute',
    'select_source',
    'media_play',
    'media_pause',
    'media_stop',
  ],
  scene: ['turn_on'],
} as const satisfies Record<string, readonly string[]>;

export type HaWritableDomain = keyof typeof HA_SERVICE_ALLOWLIST;

/** Domains that JARVIS is allowed to mutate at L1. */
export const HA_WRITABLE_DOMAINS = Object.keys(HA_SERVICE_ALLOWLIST) as HaWritableDomain[];

/** Keys that would retarget a service call beyond the single validated entity (compared lowercase). */
export const HA_TARGETING_KEYS: readonly string[] = ['entity_id', 'device_id', 'area_id', 'floor_id', 'label_id'];
export const HA_DATA_MAX_KEYS = 10;
export const HA_DATA_KEY_PATTERN = /^[a-z_]{1,32}$/;
export const HA_SCRIPT_ENTITY_PATTERN = /^script\.[a-z0-9_]+$/;
const FORBIDDEN_DATA_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];

export type HaServiceData = Record<string, string | number | boolean>;

function isWritableDomain(domain: string): domain is HaWritableDomain {
  return Object.prototype.hasOwnProperty.call(HA_SERVICE_ALLOWLIST, domain);
}

/** Returns why a service (for an already-allowlisted domain) is not allowed, or null. */
export function haServiceViolation(domain: string, service: string): string | null {
  if (!isWritableDomain(domain)) return `domain "${domain}" is not writable`;
  const allowed: readonly string[] = HA_SERVICE_ALLOWLIST[domain];
  return allowed.includes(service) ? null : `service "${domain}.${service}" is not allowed`;
}

/** Returns why `entityId` does not belong to `domain`, or null. */
export function haEntityViolation(domain: string, entityId: unknown): string | null {
  if (typeof entityId !== 'string' || entityId.length === 0) return 'entityId is required';
  return entityId.startsWith(`${domain}.`) ? null : `entityId must start with "${domain}."`;
}

/** Returns the reasons `data` is not acceptable (empty when valid or absent). */
export function haDataViolations(data: unknown): string[] {
  if (data === undefined || data === null) return [];
  if (typeof data !== 'object' || Array.isArray(data)) return ['data must be an object'];
  const keys = Object.keys(data);
  const errors: string[] = [];
  if (keys.length > HA_DATA_MAX_KEYS) errors.push(`data may have at most ${HA_DATA_MAX_KEYS} keys`);
  for (const key of keys) {
    if (HA_TARGETING_KEYS.includes(key.toLowerCase())) {
      errors.push(`data.${key}: targeting keys are not allowed (use entityId)`);
      continue;
    }
    if (FORBIDDEN_DATA_KEYS.includes(key)) {
      errors.push(`data.${key}: key not allowed`);
      continue;
    }
    if (!HA_DATA_KEY_PATTERN.test(key)) errors.push(`data.${key}: key must match ${HA_DATA_KEY_PATTERN.source}`);
    const value = (data as Record<string, unknown>)[key];
    const ok =
      typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
    if (!ok) errors.push(`data.${key}: only string, number or boolean values are allowed`);
  }
  return errors;
}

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

export interface HaCalendarEventWithSource extends HaCalendarEvent {
  calendarId: string;
  calendarName: string;
}

export interface HaAllCalendarEventsResult {
  calendars: Array<{ entityId: string; name: string }>;
  events: HaCalendarEventWithSource[];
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
const MAX_CALENDARS = 10;
const MAX_MERGED_CALENDAR_EVENTS = 40;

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

  /**
   * Calls an allowlisted service on exactly one entity of that domain. Re-checks every rule the
   * tool DTO enforces (defense in depth): the client must be safe even if called directly.
   */
  async callService(
    domain: HaWritableDomain,
    service: string,
    entityId: string,
    data: HaServiceData | undefined,
    signal: AbortSignal,
  ): Promise<{ ok: true; domain: string; service: string; entityId: string }> {
    if (!isWritableDomain(domain)) {
      throw new ToolError('forbidden', `Dominio de Home Assistant no permitido para escritura: ${String(domain)}`);
    }
    const serviceError = haServiceViolation(domain, service);
    if (serviceError) {
      throw new ToolError('forbidden', `Servicio de Home Assistant no permitido: ${domain}.${service}`);
    }
    const entityError = haEntityViolation(domain, entityId);
    if (entityError) throw new ToolError('forbidden', 'La entidad no pertenece al dominio indicado.', [entityError]);
    const dataErrors = haDataViolations(data);
    if (dataErrors.length > 0) throw new ToolError('forbidden', 'Parámetros de servicio no permitidos.', dataErrors);

    // entity_id last: it can never be overridden by `data` (targeting keys are rejected above anyway).
    const payload: Record<string, unknown> = { ...data, entity_id: entityId };
    await this.requestJson<unknown>(
      `/api/services/${encodeURIComponent(domain)}/${encodeURIComponent(service)}`,
      { method: 'POST', body: JSON.stringify(payload) },
      signal,
    );
    return { ok: true, domain, service, entityId };
  }

  /**
   * Runs one Home Assistant script (`script.turn_on`, entity id only, no variables). Only reachable
   * through the L2 `home.run_script` tool, which requires human approval before executing.
   */
  async runScript(entityId: string, signal: AbortSignal): Promise<{ ok: true; entityId: string }> {
    if (!HA_SCRIPT_ENTITY_PATTERN.test(entityId)) {
      throw new ToolError('forbidden', 'Solo se pueden ejecutar entidades script.*');
    }
    await this.requestJson<unknown>(
      '/api/services/script/turn_on',
      { method: 'POST', body: JSON.stringify({ entity_id: entityId }) },
      signal,
    );
    return { ok: true, entityId };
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

  async getAllCalendarEvents(
    startIso: string,
    endIso: string,
    signal: AbortSignal,
  ): Promise<HaAllCalendarEventsResult> {
    const entities = (await this.listEntities('calendar', signal)).slice(0, MAX_CALENDARS);
    const calendars = entities.map((e) => ({ entityId: e.entityId, name: e.friendlyName ?? e.entityId }));
    if (calendars.length === 0) {
      return { calendars: [], events: [] };
    }

    const settled = await Promise.allSettled(
      calendars.map((cal) => this.getCalendarEvents(cal.entityId, startIso, endIso, signal)),
    );

    const events: HaCalendarEventWithSource[] = [];
    let fulfilledCount = 0;
    let firstError: unknown;
    let hasError = false;

    for (let i = 0; i < settled.length; i++) {
      const result = settled[i]!;
      const cal = calendars[i]!;
      if (result.status === 'fulfilled') {
        fulfilledCount++;
        for (const ev of result.value) {
          events.push({ ...ev, calendarId: cal.entityId, calendarName: cal.name });
        }
      } else if (!hasError) {
        hasError = true;
        firstError = result.reason;
      }
    }

    if (fulfilledCount === 0 && hasError) {
      throw firstError;
    }

    events.sort((a, b) => a.start.localeCompare(b.start));
    return { calendars, events: events.slice(0, MAX_MERGED_CALENDAR_EVENTS) };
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
