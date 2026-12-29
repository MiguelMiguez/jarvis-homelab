import { Injectable } from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateBy,
  type ValidationArguments,
} from 'class-validator';
import {
  HA_CALENDAR_ENTITY_PATTERN,
  HA_DATA_KEY_PATTERN,
  HA_DATA_MAX_KEYS,
  HA_SCRIPT_ENTITY_PATTERN,
  HA_SERVICE_ALLOWLIST,
  HA_WRITABLE_DOMAINS,
  haDataViolations,
  haEntityViolation,
  haServiceViolation,
  HomeAssistantClient,
  type HaServiceData,
  type HaWritableDomain,
} from '../../integrations/home-assistant/ha.client.js';
import type { ToolContext, ToolDefinition, ToolParametersSchema } from '../tool.types.js';

const DOMAIN_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const ENTITY_PATTERN = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/;
const SERVICE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export class HomeListEntitiesArgs {
  @IsOptional()
  @IsString()
  @Matches(DOMAIN_PATTERN)
  domain?: string;
}

/** L0: list Home Assistant entities, optionally filtered by domain. */
@Injectable()
export class HomeListEntitiesTool implements ToolDefinition<HomeListEntitiesArgs> {
  readonly id = 'home.list_entities';
  readonly description =
    'Lista dispositivos y entidades de Home Assistant (ej. domain="light", "switch", "climate", "media_player", "calendar", "sensor").';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      domain: {
        type: 'string',
        pattern: '^[a-z][a-z0-9_]{0,31}$',
        description: 'Dominio opcional para filtrar (light, switch, climate, media_player, calendar, sensor, etc.).',
      },
    },
    additionalProperties: false,
  };
  readonly argsType = HomeListEntitiesArgs;

  constructor(private readonly ha: HomeAssistantClient) {}

  async execute(args: HomeListEntitiesArgs, context: ToolContext) {
    const entities = await this.ha.listEntities(args.domain, context.signal);
    return { count: entities.length, entities };
  }
}

export class HomeGetStateArgs {
  @IsString()
  @Matches(ENTITY_PATTERN)
  entityId!: string;
}

/** L0: read state and key attributes of one Home Assistant entity. */
@Injectable()
export class HomeGetStateTool implements ToolDefinition<HomeGetStateArgs> {
  readonly id = 'home.get_state';
  readonly description = 'Obtiene el estado actual y atributos principales de una entidad de Home Assistant.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      entityId: {
        type: 'string',
        pattern: '^[a-z][a-z0-9_]*\\.[a-z0-9_]+$',
        description: 'Identificador de entidad (ej. light.living, media_player.samsung_tv).',
      },
    },
    required: ['entityId'],
    additionalProperties: false,
  };
  readonly argsType = HomeGetStateArgs;

  constructor(private readonly ha: HomeAssistantClient) {}

  execute(args: HomeGetStateArgs, context: ToolContext) {
    return this.ha.getState(args.entityId, context.signal);
  }
}

/** `service` must be allowlisted for the sibling `domain` (HA_SERVICE_ALLOWLIST). */
function IsAllowedHaService(): PropertyDecorator {
  return ValidateBy({
    name: 'isAllowedHaService',
    validator: {
      validate: (value: unknown, args?: ValidationArguments) =>
        typeof value === 'string' &&
        haServiceViolation(String((args?.object as { domain?: unknown } | undefined)?.domain), value) === null,
      defaultMessage: () => 'service is not allowed for this domain',
    },
  });
}

/** `entityId` must belong to the sibling `domain` (`<domain>.<object_id>`): no domain-wide calls. */
function IsEntityOfDomain(): PropertyDecorator {
  return ValidateBy({
    name: 'isEntityOfDomain',
    validator: {
      validate: (value: unknown, args?: ValidationArguments) =>
        haEntityViolation(String((args?.object as { domain?: unknown } | undefined)?.domain), value) === null,
      defaultMessage: () => 'entityId must start with "<domain>."',
    },
  });
}

/** Flat primitive map, ≤10 snake_case keys, no targeting keys (entity_id, device_id, area_id, ...). */
function IsSafeHaServiceData(): PropertyDecorator {
  return ValidateBy({
    name: 'isSafeHaServiceData',
    validator: {
      validate: (value: unknown) => haDataViolations(value).length === 0,
      defaultMessage: () =>
        `data must be a flat object of at most ${HA_DATA_MAX_KEYS} snake_case keys with string/number/boolean values and no targeting keys (entity_id, device_id, area_id, floor_id, label_id)`,
    },
  });
}

export class HomeCallServiceArgs {
  @IsIn(HA_WRITABLE_DOMAINS)
  domain!: HaWritableDomain;

  @IsString()
  @Matches(SERVICE_PATTERN)
  @IsAllowedHaService()
  service!: string;

  @IsString()
  @Matches(ENTITY_PATTERN)
  @IsEntityOfDomain()
  entityId!: string;

  @IsOptional()
  @IsObject()
  @IsSafeHaServiceData()
  data?: HaServiceData;
}

const SERVICE_SUMMARY = Object.entries(HA_SERVICE_ALLOWLIST)
  .map(([domain, services]) => `${domain}: ${services.join('/')}`)
  .join('; ');

/** L1: invoke an allowlisted service on one Home Assistant entity (lights, switches, fans, climate, TV, scenes). */
@Injectable()
export class HomeCallServiceTool implements ToolDefinition<HomeCallServiceArgs> {
  readonly id = 'home.call_service';
  readonly description =
    `Controla un dispositivo de la casa en Home Assistant. Servicios permitidos por dominio: ${SERVICE_SUMMARY}. ` +
    'entityId es obligatorio y debe pertenecer al dominio (ej. light.escritorio). ' +
    'data solo admite valores simples y nunca entity_id/device_id/area_id. Los scripts no se ejecutan con esta herramienta.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      domain: {
        type: 'string',
        enum: [...HA_WRITABLE_DOMAINS],
        description: 'Dominio permitido de Home Assistant.',
      },
      service: {
        type: 'string',
        pattern: '^[a-z][a-z0-9_]{0,63}$',
        description: `Servicio permitido para el dominio (${SERVICE_SUMMARY}).`,
      },
      entityId: {
        type: 'string',
        pattern: '^[a-z][a-z0-9_]*\\.[a-z0-9_]+$',
        description: 'Entidad objetivo, con el mismo dominio (ej. light.escritorio, media_player.tv_samsung).',
      },
      data: {
        type: 'object',
        maxProperties: HA_DATA_MAX_KEYS,
        propertyNames: { pattern: HA_DATA_KEY_PATTERN.source },
        additionalProperties: { type: ['string', 'number', 'boolean'] },
        description:
          'Parámetros adicionales simples del servicio (ej. { "temperature": 22 } o { "source": "HDMI1" }). Sin entity_id/device_id/area_id.',
      },
    },
    required: ['domain', 'service', 'entityId'],
    additionalProperties: false,
  };
  readonly argsType = HomeCallServiceArgs;

  constructor(private readonly ha: HomeAssistantClient) {}

  execute(args: HomeCallServiceArgs, context: ToolContext) {
    return this.ha.callService(args.domain, args.service, args.entityId, args.data, context.signal);
  }
}

export class HomeRunScriptArgs {
  @IsString()
  @Matches(HA_SCRIPT_ENTITY_PATTERN)
  entityId!: string;
}

/**
 * L2: run one Home Assistant script. Scripts can do anything (unlock doors, disarm alarms), so the
 * request waits for human approval (approval flow + re-authentication) and accepts no variables.
 */
@Injectable()
export class HomeRunScriptTool implements ToolDefinition<HomeRunScriptArgs> {
  readonly id = 'home.run_script';
  readonly description =
    'Solicita ejecutar un script de Home Assistant (script.*). Requiere aprobación humana antes de ejecutarse; no acepta parámetros.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L2' as const;
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      entityId: {
        type: 'string',
        pattern: '^script\\.[a-z0-9_]+$',
        description: 'Entidad de script en Home Assistant (ej. script.modo_cine).',
      },
    },
    required: ['entityId'],
    additionalProperties: false,
  };
  readonly argsType = HomeRunScriptArgs;

  constructor(private readonly ha: HomeAssistantClient) {}

  execute(args: HomeRunScriptArgs, context: ToolContext) {
    return this.ha.runScript(args.entityId, context.signal);
  }
}

export class HomeCalendarEventsArgs {
  @IsOptional()
  @IsString()
  @Matches(/^calendar\.[a-z0-9_]+$/)
  entityId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fromDate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  daysAhead?: number;
}

/** L0: fetch upcoming Google Calendar events via Home Assistant calendar.* entity (ADR-0018). */
@Injectable()
export class HomeCalendarEventsTool implements ToolDefinition<HomeCalendarEventsArgs> {
  readonly id = 'home.calendar_events';
  readonly description =
    'Consulta los próximos eventos de los calendarios conectados en Home Assistant (Google Calendar). ' +
    'Si omitís entityId, consulta automáticamente todos los calendarios disponibles (recomendado cuando el usuario pregunta por su agenda).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      entityId: {
        type: 'string',
        pattern: '^calendar\\.[a-z0-9_]+$',
        description:
          'Entidad de calendario opcional en Home Assistant (ej. calendar.personal). Si se omite, consulta todos los calendarios calendar.* disponibles.',
      },
      fromDate: {
        type: 'string',
        pattern: '^\\d{4}-\\d{2}-\\d{2}$',
        description: 'Fecha inicial opcional en formato YYYY-MM-DD (por defecto hoy).',
      },
      daysAhead: {
        type: 'integer',
        minimum: 1,
        maximum: 60,
        description: 'Cantidad de días hacia adelante a consultar (1–60, por defecto 3).',
      },
    },
    additionalProperties: false,
  };
  readonly argsType = HomeCalendarEventsArgs;

  constructor(private readonly ha: HomeAssistantClient) {}

  async execute(args: HomeCalendarEventsArgs, context: ToolContext) {
    const days = args.daysAhead ?? 3;
    const start = args.fromDate ? new Date(`${args.fromDate}T00:00:00Z`) : new Date();
    const end = new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
    if (args.entityId) {
      const events = await this.ha.getCalendarEvents(
        args.entityId,
        start.toISOString(),
        end.toISOString(),
        context.signal,
      );
      return { entityId: args.entityId, from: start.toISOString(), daysAhead: days, count: events.length, events };
    }
    const { calendars, events } = await this.ha.getAllCalendarEvents(
      start.toISOString(),
      end.toISOString(),
      context.signal,
    );
    return { calendars, from: start.toISOString(), daysAhead: days, count: events.length, events };
  }
}

const CALENDAR_DATE_OR_DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?)?$/;

export class HomeCalendarCreateEventArgs {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  summary!: string;

  @IsString()
  @Matches(CALENDAR_DATE_OR_DATETIME_PATTERN)
  start!: string;

  @IsOptional()
  @IsString()
  @Matches(CALENDAR_DATE_OR_DATETIME_PATTERN)
  end?: string;

  @IsOptional()
  @IsString()
  @Matches(HA_CALENDAR_ENTITY_PATTERN)
  entityId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;
}

/** L1 admin-only: create an event in Google Calendar via Home Assistant's `calendar.create_event` service. */
@Injectable()
export class HomeCalendarCreateEventTool implements ToolDefinition<HomeCalendarCreateEventArgs> {
  readonly id = 'home.calendar_create_event';
  readonly description =
    'Crea un evento en un calendario de Home Assistant (Google Calendar). Si se omite entityId, usa automáticamente el calendario editable principal. ' +
    'Para eventos de día completo (YYYY-MM-DD), end es exclusivo (ej. del 16 al 24 inclusive → start="2027-01-16", end="2027-01-25"); ' +
    'para eventos con horario (YYYY-MM-DDTHH:MM:SS), si se omite end dura 1 hora.';
  readonly category = 'write' as const;
  readonly riskLevel = 'L1' as const;
  /** Admin-only: Google Calendar in Home Assistant belongs to the admin account. */
  readonly requiredRoles = ['admin'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description: 'Título del evento.',
      },
      start: {
        type: 'string',
        pattern: CALENDAR_DATE_OR_DATETIME_PATTERN.source,
        description: 'Inicio: YYYY-MM-DD para día completo o YYYY-MM-DDTHH:MM:SS para evento con horario.',
      },
      end: {
        type: 'string',
        pattern: CALENDAR_DATE_OR_DATETIME_PATTERN.source,
        description:
          'Fin opcional en el mismo formato que start. En día completo es exclusivo; en horario, por defecto +1 hora.',
      },
      entityId: {
        type: 'string',
        pattern: HA_CALENDAR_ENTITY_PATTERN.source,
        description:
          'Entidad calendar.* opcional. Si se omite, se usa el primer calendario editable disponible.',
      },
      description: {
        type: 'string',
        maxLength: 500,
        description: 'Descripción o notas opcionales del evento.',
      },
      location: {
        type: 'string',
        maxLength: 200,
        description: 'Ubicación opcional del evento.',
      },
    },
    required: ['summary', 'start'],
    additionalProperties: false,
  };
  readonly argsType = HomeCalendarCreateEventArgs;

  constructor(private readonly ha: HomeAssistantClient) {}

  execute(args: HomeCalendarCreateEventArgs, context: ToolContext) {
    return this.ha.createCalendarEvent(args, context.signal);
  }
}

export const HOME_TOOLS = [
  HomeListEntitiesTool,
  HomeGetStateTool,
  HomeCallServiceTool,
  HomeCalendarEventsTool,
  HomeCalendarCreateEventTool,
  HomeRunScriptTool,
];
