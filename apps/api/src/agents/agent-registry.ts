import { Injectable } from '@nestjs/common';
import type {
  RoutingCandidateTrace,
  RoutingDecisionTrace,
  RoutingMode,
  SemanticToolCandidateTrace,
} from '../chat/chat-trace.types.js';
import {
  DEFAULT_OFFERED_TOOL_CAP,
  MAX_OFFERED_TOOLS,
  SemanticToolRetriever,
} from '../tools/semantic-tool-retriever.service.js';
import type { ToolDefinition } from '../tools/tool.types.js';
import type { AgentId, AgentProfile, AgentSelector } from './agent.types.js';

export const AGENT_PROFILES: readonly AgentProfile[] = [
  {
    id: 'orchestrator',
    name: 'Asistente general',
    description: 'Coordina consultas generales o que cruzan varios dominios del homelab.',
    systemInstructions:
      'Coordinador central: separá dominios, llamá tools.discover si falta una capacidad y verificá cada paso con herramientas reales.',
    allowedToolPrefixes: ['*'],
    maxSteps: 8,
    taskModelKey: 'general',
  },
  {
    id: 'homelab',
    name: 'Infraestructura',
    description: 'Estado del servidor, contenedores, discos, SMART, GPU, backups y acciones host.*.',
    systemInstructions:
      'Infraestructura Linux/Docker. Diagnosticá solo con métricas reales de herramientas; agrupá lecturas (status, logs, metrics) en paralelo y separá hechos de hipótesis.',
    allowedToolPrefixes: ['homelab.', 'host.', 'system.', 'ai.', 'gaming.status', 'notify.send', 'tools.discover'],
    maxSteps: 7,
    taskModelKey: 'homelab',
  },
  {
    id: 'research',
    name: 'Investigación',
    description: 'Búsqueda web privada (SearXNG) y lectura de fuentes externas con citas.',
    systemInstructions:
      'Investigación web (web.search, web.fetch_page con https://). Intentá siempre antes de decir que no accedés. Citá título, URL y fecha.',
    allowedToolPrefixes: [
      'web.',
      'knowledge.search',
      'knowledge.navigate',
      'knowledge.save_note',
      'memory.recall',
      'system.current_time',
      'notify.send',
      'tools.discover',
    ],
    maxSteps: 8,
    taskModelKey: 'research',
  },
  {
    id: 'developer',
    name: 'Programador',
    description: 'Contexto de repositorios Git solo lectura, GitHub, arquitectura, debugging y decisiones técnicas.',
    systemInstructions:
      'Ingeniería/Git/GitHub. Invocá github.pinned_repos, github.list_repos o git.* antes de responder; nunca inventes URLs, commits, issues ni PRs. Escrituras: create_issue, comment_issue, update_issue (merge PR es L2).',
    allowedToolPrefixes: [
      'git.',
      'github.',
      'knowledge.search',
      'knowledge.list',
      'knowledge.read',
      'knowledge.save_note',
      'knowledge.navigate',
      'memory.recall',
      'web.search',
      'web.fetch_page',
      'system.current_time',
      'notify.send',
      'tools.discover',
    ],
    maxSteps: 8,
    taskModelKey: 'coding',
  },
  {
    id: 'memory',
    name: 'Memoria y recordatorios',
    description: 'Recuerdos personales, recordatorios (pendientes/completados), base de conocimiento RAG y mapa mental.',
    systemInstructions:
      'Memoria, RAG y recordatorios (CRUD completo por UUID o título). Antes de editar/completar/borrar, resolvé el ID real con reminder.list / memory.recall / knowledge.navigate y ejecutá la escritura en el mismo turno.',
    allowedToolPrefixes: ['memory.', 'reminder.', 'knowledge.', 'system.current_time', 'notify.send', 'tools.discover'],
    maxSteps: 7,
    taskModelKey: 'general',
  },
  {
    id: 'workspace',
    name: 'Notion y Google Drive',
    description: 'Páginas y bases de datos de Notion, búsqueda/lectura de Google Drive e importación al RAG local.',
    systemInstructions:
      'Notion y Google Drive. Notion: aceptá URL/slug; para noticias usá web.search (categories="news") + system.current_time antes de notion.create_page (usa padre por defecto o parentPageId; databaseId solo para DB). append_blocks agrega Markdown; archive_page archiva. Drive: drive.search → parentFolderId o drive.read_file; si da 0 resultados ampliá la búsqueda.',
    allowedToolPrefixes: [
      'notion.',
      'drive.',
      'web.search',
      'web.fetch_page',
      'knowledge.search',
      'knowledge.list',
      'knowledge.read',
      'knowledge.navigate',
      'knowledge.save_note',
      'memory.recall',
      'system.current_time',
      'notify.send',
      'tools.discover',
    ],
    maxSteps: 9,
    taskModelKey: 'general',
  },
  {
    id: 'productivity',
    name: 'Proyectos, tareas y agenda',
    description: 'Proyectos, tareas, notas, agenda unificada, Google Calendar y automatizaciones programadas.',
    systemInstructions:
      'Productividad y automatizaciones (CRUD por UUID o nombre). En productivity.create_task, projectId/projectName son opcionales: omitilos si la tarea no pertenece a un proyecto; solo creá o vinculá un proyecto si el usuario lo pidió. Para rutinas que consulten web/Notion/Drive/GitHub usá actionType="assistant_prompt" (sin notify_message estático); en horario silencioso pasá notifyOnComplete:false y respectQuietHours:false.',
    allowedToolPrefixes: [
      'productivity.',
      'automation.',
      'home.calendar_',
      'reminder.',
      'knowledge.navigate',
      'knowledge.list',
      'knowledge.read',
      'knowledge.search',
      'memory.recall',
      'system.current_time',
      'notify.send',
      'tools.discover',
    ],
    maxSteps: 8,
    taskModelKey: 'general',
  },
  {
    id: 'media',
    name: 'Multimedia y Gaming',
    description: 'Jellyfin, Radarr, Sonarr, descargas, Spotify, TV Samsung y Gaming Mode.',
    systemInstructions:
      'Multimedia, Spotify y Gaming. Usá media.search→media.request, gaming.status antes de opinar, spotify.search/devices→spotify.control. Invocá siempre media.status antes de informar avances o cancelar descargas (para obtener source y queueId).',
    allowedToolPrefixes: [
      'media.',
      'spotify.',
      'gaming.',
      'home.get_state',
      'home.list_entities',
      'system.current_time',
      'notify.send',
      'tools.discover',
    ],
    maxSteps: 7,
    taskModelKey: 'general',
  },
  {
    id: 'home',
    name: 'Domótica',
    description: 'Control y consulta de entidades de Home Assistant y visión USB local puntual.',
    systemInstructions:
      'Domótica y visión local. Controlás dispositivos de Home Assistant (incl. TV Samsung vía home.call_service o media.play_on_tv). Consultá home.list_entities/get_state antes de actuar; scripts son L2. Webcam USB: vision.analyze_snapshot (solo local).',
    allowedToolPrefixes: [
      'home.list_entities',
      'home.get_state',
      'home.call_service',
      'home.run_script',
      'media.play_on_tv',
      'vision.',
      'system.current_time',
      'notify.send',
      'tools.discover',
    ],
    maxSteps: 6,
    taskModelKey: 'general',
  },
];

interface HeuristicRule {
  agentId: AgentId;
  keywords: readonly string[];
}

const HEURISTIC_RULES: readonly HeuristicRule[] = [
  {
    agentId: 'developer',
    keywords: [
      'repo',
      'repositorio',
      'repositorios',
      'commit',
      'commits',
      'diff',
      'branch',
      'rama',
      'pull request',
      'typescript',
      'nestjs',
      'prisma',
      'codigo',
      'refactor',
      'stacktrace',
      'git',
      'github',
      'github.com',
      'pineados',
      'piñados',
      'pinned',
      'pined',
      'estrellas',
      'stars',
      'issue',
      'issues',
      'workflow',
      'workflows',
      'github actions',
    ],
  },
  {
    agentId: 'research',
    keywords: [
      'busca en internet',
      'investiga',
      'documentacion',
      'compara',
      'https://',
      'http://',
      'entra a',
      'entrar a',
      'entres a',
      'pagina web',
      'sitio web',
      'lee esta pagina',
      'busca en la web',
      'articulo',
      'noticias',
      'noticia',
      'novedades',
      'que paso en',
      'semana pasada',
      'ultimas noticias',
      'resumen de noticias',
      'resumen del dia',
      'dia de ayer',
      'resumen de ayer',
      'politica',
      'politico',
      'economia',
      'economico',
      'titulares',
      'diario',
      'prensa',
      'actualidad',
      'eventos recientes',
    ],
  },
  {
    agentId: 'homelab',
    keywords: [
      'contenedor',
      'contenedores',
      'docker',
      'disco',
      'discos',
      'smart',
      'backup',
      'backups',
      'restic',
      'apt',
      'gpu',
      'vram',
      'temperatura',
      'servidor',
      'homelab',
      'reinicia',
      'adguard',
      'dns',
      'bloqueos',
      'logs',
      'endpoints',
      'latencia',
      'ollama',
      'proveedores',
      'tokens',
      'presupuesto cloud',
    ],
  },
  {
    agentId: 'media',
    keywords: [
      'pelicula',
      'peliculas',
      'serie',
      'series',
      'episodio',
      'episodios',
      'capitulo',
      'capitulos',
      'temporada',
      'jellyfin',
      'sonarr',
      'radarr',
      'descarga',
      'descargas',
      'descargando',
      'cola de descarga',
      'cancelar descarga',
      'cancela la descarga',
      'cancelen las descargas',
      'detener descarga',
      'spotify',
      'open.spotify.com',
      'musica',
      'cancion',
      'canciones',
      'playlist',
      'reproducir',
      'reproduci',
      'pausa',
      'pausar',
      'volumen',
      'gaming',
      'steam',
      'pcsx2',
    ],
  },
  {
    agentId: 'memory',
    keywords: [
      'recordatorio',
      'recordatorios',
      'recordadorio',
      'recordadorios',
      'recordame',
      'recorda',
      'recordar',
      'acordame',
      'acordarme',
      'acordate',
      'recuerdo',
      'recuerdos',
      'memoria',
      'memoriza',
      'memorizar',
      'alarma',
      'alarmas',
      'olvida',
      'olvidate',
      'conocimiento',
      'mapa mental',
    ],
  },
  {
    agentId: 'workspace',
    keywords: [
      'notion',
      'notion.so',
      'notion.com',
      'notion.site',
      'subpagina',
      'subpaginas',
      'drive',
      'google drive',
      'gdrive',
      'mi unidad',
      'google docs',
      'google sheets',
      'drive.google.com',
      'docs.google.com',
    ],
  },
  {
    agentId: 'productivity',
    keywords: [
      'calendario',
      'agenda',
      'agendame',
      'reunion',
      'tarea',
      'tareas',
      'nueva tarea',
      'crear tarea',
      'creame una tarea',
      'agregar tarea',
      'lista de tareas',
      'agregale',
      'subtarea',
      'subtareas',
      'completar tarea',
      'marcar como hecha',
      'tareas pendientes',
      'pendientes de',
      'mis pendientes',
      'en pendientes',
      'un pendiente',
      'nuevo pendiente',
      'to-do',
      'backlog',
      'anotame',
      'anota',
      'proyecto',
      'proyectos',
      'nuevo proyecto',
      'kanban',
      'tablero',
      'nota',
      'notas',
      'mi dia',
      'que tengo hoy',
      'automatizacion',
      'automatizaciones',
      'rutina programada',
      'horario silencioso',
      'todos los dias',
      'cada dia',
      'diariamente',
      'todas las mananas',
      'todas las noches',
      'semanalmente',
      'cada semana',
      'programar',
      'programame',
      'notificacion',
      'notificame',
      'avisame',
      'mandame una notificacion',
      'enviar notificacion',
      'ntfy',
    ],
  },
  {
    agentId: 'home',
    keywords: [
      'luz',
      'luces',
      'tele',
      'tv',
      'televisor',
      'television',
      'smart tv',
      'samsung',
      'prender',
      'prendeme',
      'prende',
      'encender',
      'encendeme',
      'enciende',
      'apagar',
      'apagame',
      'apaga',
      'domotica',
      'dispositivo',
      'dispositivos',
      'aire acondicionado',
      'ventilador',
      'termostato',
      'living',
      'habitacion',
      'cuarto',
      'cocina',
      'home assistant',
      'escena',
      'script',
      'scripts',
      'enchufe',
      'camara',
      'webcam',
      'mira la camara',
      'mira la webcam',
      'que ves en la camara',
      'que ves en la webcam',
      'que hay en la camara',
      'que ves ahi',
    ],
  },
];

const BARE_DOMAIN_RE =
  /(?<![a-z0-9@._-])(?:www\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|dev|io|app|ai|edu|gov|ar|es|co|me|xyz|info|tech|cloud|site|online)(?:\.[a-z]{2})?(?![a-z0-9_-])/i;

const INTEGRATED_SERVICE_URL_RE =
  /https?:\/\/(?:[a-z0-9-]+\.)?(?:notion\.so|notion\.com|notion\.site|github\.com|drive\.google\.com|docs\.google\.com|open\.spotify\.com)(?:\/[^\s]*)?/gi;

const INTEGRATED_SERVICE_HOST_RE =
  /\b(?:[a-z0-9-]+\.)?(?:notion\.so|notion\.com|notion\.site|github\.com|drive\.google\.com|docs\.google\.com|open\.spotify\.com)(?:\/[^\s]*)?/gi;

const CONTINUATION_CUE_RE =
  /\b(ese|esa|eso|esos|esas|lo anterior|lo mismo|al mismo|a ese|a esa|del dia de ayer|de ayer|hacelo|ejecutalo|probalo|cargalo|guardalo|subilo|envialo|mandalo|notificalo|cuando se cree|dentro de ella)\b/;

function matchesKeyword(normalizedPadded: string, keyword: string): boolean {
  if (keyword.includes(' ') || keyword.includes('://')) {
    return normalizedPadded.includes(keyword);
  }
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Avoid matching "homelab" inside the repository name "jarvis-homelab".
  if (keyword === 'homelab') {
    return new RegExp(`(?<![a-z0-9-])${escaped}(?![a-z0-9-])`).test(normalizedPadded);
  }
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(normalizedPadded);
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

/** Validates static agent definitions at startup (fail fast). */
export function assertValidAgents(profiles: readonly AgentProfile[]): void {
  const seen = new Set<string>();
  for (const profile of profiles) {
    if (seen.has(profile.id)) {
      throw new Error(`Duplicate agent id: ${profile.id}`);
    }
    seen.add(profile.id);
    if (!Number.isInteger(profile.maxSteps) || profile.maxSteps < 1 || profile.maxSteps > 10) {
      throw new Error(`Agent "${profile.id}" maxSteps must be an integer in 1..10`);
    }
    if (profile.allowedToolPrefixes.length === 0) {
      throw new Error(`Agent "${profile.id}" must declare at least one tool prefix`);
    }
  }
}

export function toolMatchesPrefixes(toolId: string, prefixes: readonly string[]): boolean {
  for (const prefix of prefixes) {
    if (prefix === '*') return true;
    if (prefix.endsWith('.') || prefix.endsWith('_')) {
      if (toolId.startsWith(prefix)) return true;
    } else if (toolId === prefix) {
      return true;
    }
  }
  return false;
}

export const ORCHESTRATOR_AUTO_TOOL_PREFIXES: readonly string[] = [
  'system.current_time',
  'knowledge.navigate',
  'memory.recall',
  'memory.remember',
  'web.search',
  'homelab.status',
  'productivity.agenda',
];

export function isFallbackOrchestrator(agent: Pick<AgentProfile, 'id' | 'allowedToolPrefixes'>): boolean {
  return (
    agent.id === 'orchestrator' &&
    agent.allowedToolPrefixes.length === ORCHESTRATOR_AUTO_TOOL_PREFIXES.length &&
    agent.allowedToolPrefixes.every((p, idx) => p === ORCHESTRATOR_AUTO_TOOL_PREFIXES[idx])
  );
}

const SHARED_UTILITY_PREFIXES = new Set([
  'system.current_time',
  'notify.send',
  'memory.recall',
  'knowledge.search',
  'knowledge.navigate',
  'tools.discover',
]);

const CHAINED_STEPS_DIRECTIVE =
  'Multidominio: lecturas en paralelo primero → verificá IDs reales → escrituras en el paso siguiente. Usá tools.discover si falta capacidad; sin placeholders.';

export interface ResolvedAgentWithTrace {
  profile: AgentProfile;
  trace: Omit<RoutingDecisionTrace, 'offeredTools' | 'unconfiguredIntegrations'>;
}

export interface SelectToolsForTurnParams<T extends Pick<ToolDefinition, 'id' | 'description' | 'parameters' | 'isAvailable'>> {
  agent: AgentProfile;
  routingMode: RoutingMode;
  userMessage: string;
  candidates: readonly T[];
  maxTools?: number;
  signal?: AbortSignal;
}

export interface SelectedTurnTools<T> {
  offeredTools: T[];
  unavailableTools: T[];
  semanticToolCandidates: SemanticToolCandidateTrace[];
}

export const DISCOVER_TOOL_ID = 'tools.discover';

/** Essential read prerequisites automatically pulled alongside selected write tools when room allows. */
const PAIRED_READ_PREREQUISITES: Readonly<Record<string, readonly string[]>> = {
  'reminder.update': ['reminder.list'],
  'reminder.complete': ['reminder.list'],
  'reminder.delete': ['reminder.list'],
  'home.call_service': ['home.list_entities'],
  'home.run_script': ['home.list_entities'],
  'media.request': ['media.search'],
  'media.cancel_download': ['media.status'],
  'spotify.control': ['spotify.search', 'spotify.devices'],
  'notion.update_page': ['notion.search'],
  'notion.append_blocks': ['notion.search'],
  'notion.archive_page': ['notion.search'],
  'productivity.create_task': ['productivity.list_projects'],
  'productivity.update_task': ['productivity.list_tasks'],
  'productivity.delete_task': ['productivity.list_tasks'],
  'productivity.update_note': ['productivity.list_notes'],
  'productivity.delete_note': ['productivity.list_notes'],
  'productivity.update_project': ['productivity.list_projects'],
  'productivity.delete_project': ['productivity.list_projects'],
  'automation.update': ['automation.list'],
  'automation.toggle': ['automation.list'],
  'automation.delete': ['automation.list'],
  'automation.run_now': ['automation.list'],
  'memory.update': ['memory.recall'],
  'memory.forget': ['memory.recall'],
  'knowledge.delete_note': ['knowledge.list'],
  'knowledge.read': ['knowledge.list'],
  'github.update_issue': ['github.list_issues'],
  'github.comment_issue': ['github.list_issues'],
};

interface DetailedMatch {
  agentId: AgentId;
  score: number;
  matchedKeywords: string[];
}

/**
 * Registry of sequential logical specialist agents (no extra VRAM/models).
 * Enforces least-privilege tool scoping per specialist while keeping role/locality guards intact.
 */
@Injectable()
export class AgentRegistry {
  private readonly byId: Map<AgentId, AgentProfile>;
  private readonly retriever: SemanticToolRetriever;

  constructor(
    profiles: readonly AgentProfile[] = AGENT_PROFILES,
    retriever: SemanticToolRetriever = new SemanticToolRetriever(),
  ) {
    assertValidAgents(profiles);
    this.byId = new Map(profiles.map((p) => [p.id, p]));
    this.retriever = retriever;
  }

  list(): readonly AgentProfile[] {
    return [...this.byId.values()];
  }

  get(id: AgentId): AgentProfile {
    return this.byId.get(id) ?? this.byId.get('orchestrator')!;
  }

  /**
   * Resolves an explicit agent id or classifies the user prompt deterministically (zero extra LLM calls).
   * Supports multi-domain chained composition (max 3 specialists, maxSteps=8) and follow-up continuity
   * using recent user turns, avoiding falling back to all 75+ tools on auto mode.
   */
  resolve(
    requested: AgentSelector | undefined,
    userMessage: string,
    recentUserMessages: readonly string[] = [],
  ): AgentProfile {
    return this.resolveWithTrace(requested, userMessage, recentUserMessages).profile;
  }

  /** Same resolution as `resolve()`, plus a structured explanation of why this agent/composition was chosen. */
  resolveWithTrace(
    requested: AgentSelector | undefined,
    userMessage: string,
    recentUserMessages: readonly string[] = [],
  ): ResolvedAgentWithTrace {
    const requestedSelector: AgentSelector = requested ?? 'auto';
    if (requested && requested !== 'auto') {
      const explicit = this.byId.get(requested);
      if (explicit) {
        return {
          profile: explicit,
          trace: {
            requested: requestedSelector,
            selectedAgentId: explicit.id,
            selectedAgentName: explicit.name,
            mode: 'explicit',
            reason: `Seleccionaste manualmente el agente «${explicit.name}».`,
            candidates: [],
          },
        };
      }
    }

    const matched = this.scoreMessageDetailed(userMessage);
    const toCandidates = (items: readonly DetailedMatch[]): RoutingCandidateTrace[] =>
      items.slice(0, 5).map((m) => ({
        agentId: m.agentId,
        agentName: this.get(m.agentId).name,
        score: m.score,
        matchedKeywords: m.matchedKeywords.slice(0, 8),
      }));

    if (matched.length > 0) {
      let chosen = matched;
      let mode: RoutingMode = 'auto';
      let continuityNote = '';
      if (
        matched.length < 3 &&
        recentUserMessages.length > 0 &&
        CONTINUATION_CUE_RE.test(normalizeText(userMessage))
      ) {
        const prevMatched = this.scoreMessageDetailed(recentUserMessages[0]!);
        const existingIds = new Set(matched.map((m) => m.agentId));
        const extra = prevMatched.find((m) => !existingIds.has(m.agentId));
        if (extra) {
          chosen = [...matched, extra].slice(0, 3);
          mode = 'continuation';
          continuityNote = ` Se sumó «${this.get(extra.agentId).name}» por continuidad con el turno anterior.`;
        }
      }
      const profile = this.profileForMatches(chosen);
      const composedAgents =
        chosen.length > 1
          ? chosen.slice(0, 3).map((m) => ({ id: m.agentId, name: this.get(m.agentId).name }))
          : undefined;
      const topSummary = chosen
        .slice(0, 3)
        .map((m) => {
          const kw = m.matchedKeywords.slice(0, 3).join(', ');
          return kw ? `${this.get(m.agentId).name} (${kw})` : this.get(m.agentId).name;
        })
        .join(' + ');
      const reason =
        chosen.length > 1
          ? `Se combinaron ${chosen.slice(0, 3).length} especialistas por coincidencias en múltiples dominios: ${topSummary}.${continuityNote}`
          : `Se eligió «${profile.name}» por coincidencias en: ${chosen[0]!.matchedKeywords.slice(0, 5).join(', ') || 'dominio detectado'}.`;
      return {
        profile,
        trace: {
          requested: requestedSelector,
          selectedAgentId: profile.id,
          selectedAgentName: profile.name,
          mode,
          reason,
          candidates: toCandidates(chosen),
          ...(composedAgents && { composedAgents }),
        },
      };
    }

    // Follow-up continuity: inherit the most recent matching user turn (up to 3 back).
    for (let i = 0; i < Math.min(3, recentUserMessages.length); i++) {
      const prevMatched = this.scoreMessageDetailed(recentUserMessages[i]!);
      if (prevMatched.length > 0) {
        const profile = this.profileForMatches(prevMatched);
        const composedAgents =
          prevMatched.length > 1
            ? prevMatched.slice(0, 3).map((m) => ({ id: m.agentId, name: this.get(m.agentId).name }))
            : undefined;
        return {
          profile,
          trace: {
            requested: requestedSelector,
            selectedAgentId: profile.id,
            selectedAgentName: profile.name,
            mode: 'continuation',
            reason: `No hubo palabras clave nuevas; se heredó «${profile.name}» del turno de usuario anterior (#${i + 1} hacia atrás).`,
            candidates: toCandidates(prevMatched),
            ...(composedAgents && { composedAgents }),
          },
        };
      }
    }

    // Generic greeting / zero-match turn: expose a compact core toolset instead of all 75+ tools.
    const base = this.get('orchestrator');
    const profile: AgentProfile = {
      ...base,
      allowedToolPrefixes: ORCHESTRATOR_AUTO_TOOL_PREFIXES,
      maxSteps: 6,
    };
    return {
      profile,
      trace: {
        requested: requestedSelector,
        selectedAgentId: profile.id,
        selectedAgentName: profile.name,
        mode: 'fallback',
        reason: 'No se detectaron dominios específicos; se usa el conjunto básico compacto del asistente general.',
        candidates: [],
      },
    };
  }

  private scoreMessageDetailed(text: string): DetailedMatch[] {
    const normalized = ` ${normalizeText(text)} `;
    const forResearchUrls = normalized
      .replace(INTEGRATED_SERVICE_URL_RE, ' ')
      .replace(INTEGRATED_SERVICE_HOST_RE, ' ');
    const scored: DetailedMatch[] = [];
    for (const rule of HEURISTIC_RULES) {
      const target = rule.agentId === 'research' ? forResearchUrls : normalized;
      let score = 0;
      const matchedKeywords: string[] = [];
      for (const kw of rule.keywords) {
        if (matchesKeyword(target, kw)) {
          score += 1;
          matchedKeywords.push(kw);
        }
      }
      if (rule.agentId === 'research' && BARE_DOMAIN_RE.test(forResearchUrls)) {
        const domainMatch = BARE_DOMAIN_RE.exec(forResearchUrls)?.[0];
        score += 2;
        matchedKeywords.push(domainMatch ? `dominio:${domainMatch}` : 'dominio web');
      }
      if (score > 0) {
        scored.push({ agentId: rule.agentId, score, matchedKeywords });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  private profileForMatches(matched: readonly { agentId: AgentId; score: number }[]): AgentProfile {
    if (matched.length === 1) {
      return this.get(matched[0]!.agentId);
    }
    const chosen = matched.slice(0, 3).map((m) => this.get(m.agentId));
    const composedDomainPrefixes = chosen
      .map((a) => a.allowedToolPrefixes.filter((p) => !SHARED_UTILITY_PREFIXES.has(p)))
      .filter((prefixes) => prefixes.length > 0);
    return {
      id: 'orchestrator',
      name: chosen.map((a) => a.name).join(' + '),
      description: chosen.map((a) => a.description).join(' | '),
      systemInstructions: [
        ...chosen.map((a) => `[${a.name}] ${a.systemInstructions}`),
        CHAINED_STEPS_DIRECTIVE,
      ].join('\n'),
      allowedToolPrefixes: [...new Set(chosen.flatMap((a) => a.allowedToolPrefixes))],
      ...(composedDomainPrefixes.length > 0 && { composedDomainPrefixes }),
      maxSteps: 10,
      taskModelKey: chosen[0]?.taskModelKey ?? 'general',
    };
  }

  filterTools<T extends Pick<ToolDefinition, 'id'>>(agent: AgentProfile, available: readonly T[]): T[] {
    return available.filter((tool) => toolMatchesPrefixes(tool.id, agent.allowedToolPrefixes));
  }

  /**
   * Hybrid semantic + lexical tool selection bounded to 10–14 tools (ADR-0030).
   * Always ranks strictly within `params.candidates` (already filtered by RBAC & locality)
   * and keeps `tools.discover` available so the model can unlock missing capabilities mid-turn.
   */
  async selectToolsForTurn<T extends Pick<ToolDefinition, 'id' | 'description' | 'parameters' | 'isAvailable'>>(
    params: SelectToolsForTurnParams<T>,
  ): Promise<SelectedTurnTools<T>> {
    const cap = Math.max(1, Math.min(MAX_OFFERED_TOOLS, params.maxTools ?? DEFAULT_OFFERED_TOOL_CAP));
    const available = params.candidates.filter((t) => t.isAvailable?.() !== false);
    const unavailableTools = params.candidates.filter((t) => t.isAvailable?.() === false);

    const discoverTool = available.find((t) => t.id === DISCOVER_TOOL_ID);
    const nonDiscover = available.filter((t) => t.id !== DISCOVER_TOOL_ID);
    const contentCap = discoverTool ? Math.max(0, cap - 1) : cap;
    const byId = new Map(nonDiscover.map((t) => [t.id, t]));

    const isWideOrFallback =
      params.routingMode === 'fallback' || params.agent.allowedToolPrefixes.includes('*');

    const selected = new Map<string, T>();
    const semanticToolCandidates: SemanticToolCandidateTrace[] = [];

    const addTool = (tool: T | undefined) => {
      if (!tool || selected.has(tool.id) || selected.size >= contentCap) return;
      selected.set(tool.id, tool);
    };

    const addWithPrerequisites = (tool: T) => {
      if (selected.has(tool.id) || selected.size >= contentCap) return;
      const prereqs = PAIRED_READ_PREREQUISITES[tool.id] ?? [];
      for (const prereqId of prereqs) {
        if (selected.size >= contentCap - 1) break;
        const prereq = byId.get(prereqId);
        if (prereq) addTool(prereq);
      }
      addTool(tool);
    };

    if (isWideOrFallback) {
      const ranked = await this.retriever.retrieve(params.userMessage, nonDiscover, {
        limit: contentCap,
        signal: params.signal,
      });
      for (const item of ranked) {
        semanticToolCandidates.push({
          toolId: item.tool.id,
          score: item.score,
          source: item.source,
        });
        if (item.score > 0.12) {
          addWithPrerequisites(item.tool);
        }
      }
      // Fill remaining slots with compact core orchestrator tools so greetings/broad prompts stay grounded.
      for (const coreId of ORCHESTRATOR_AUTO_TOOL_PREFIXES) {
        addTool(byId.get(coreId));
      }
      // If query had weak lexical scores, still include top ranked candidates up to contentCap.
      for (const item of ranked) {
        addTool(item.tool);
      }
    } else {
      const specialistAvailable = this.filterTools(params.agent, nonDiscover);
      const ranked = await this.retriever.retrieve(params.userMessage, specialistAvailable, {
        limit: Math.max(contentCap, Math.min(specialistAvailable.length, MAX_OFFERED_TOOLS)),
        skipCap: Boolean(params.agent.composedDomainPrefixes?.length),
        signal: params.signal,
      });
      for (const item of ranked) {
        semanticToolCandidates.push({
          toolId: item.tool.id,
          score: item.score,
          source: item.source,
        });
      }
      if (specialistAvailable.length <= contentCap) {
        for (const tool of specialistAvailable) addTool(tool);
      } else {
        // Fairness seed for composed multi-domain specialists so one dominant domain cannot crowd out the others.
        if (params.agent.composedDomainPrefixes?.length) {
          for (const domainPrefixes of params.agent.composedDomainPrefixes) {
            let domainAdded = 0;
            for (const item of ranked) {
              if (domainAdded >= 2 || selected.size >= contentCap) break;
              if (toolMatchesPrefixes(item.tool.id, domainPrefixes)) {
                const before = selected.size;
                addWithPrerequisites(item.tool);
                if (selected.size > before) domainAdded += 1;
              }
            }
          }
        }
        for (const item of ranked) {
          addWithPrerequisites(item.tool);
        }
        for (const tool of specialistAvailable) {
          addTool(tool);
        }
      }
    }

    const offeredTools = [...selected.values()];
    if (discoverTool) offeredTools.push(discoverTool);

    const specialistUnavailable = isWideOrFallback
      ? unavailableTools
      : this.filterTools(params.agent, unavailableTools);

    return {
      offeredTools,
      unavailableTools: specialistUnavailable,
      semanticToolCandidates: semanticToolCandidates.slice(0, MAX_OFFERED_TOOLS),
    };
  }
}
