import { createHash } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { EmbeddingService } from '../profile/embedding.service.js';
import type { ToolDefinition } from './tool.types.js';

export const DEFAULT_OFFERED_TOOL_CAP = 12;
export const MAX_OFFERED_TOOLS = 14;
export const MAX_DISCOVERED_TOOLS_PER_CALL = 6;
export const MAX_TOTAL_STAGE_TOOLS = 18;

const WARMUP_CONCURRENCY = 4;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const SEMANTIC_WEIGHT = 0.65;
const LEXICAL_WEIGHT = 0.35;

export type RetrievalSource = 'hybrid' | 'semantic' | 'lexical';

export interface RetrievedToolCandidate<T extends Pick<ToolDefinition, 'id' | 'description' | 'parameters'> = ToolDefinition> {
  tool: T;
  score: number;
  source: RetrievalSource;
}

export interface RetrieveToolsOptions {
  limit?: number;
  skipCap?: boolean;
  domain?: string;
  minScore?: number;
  signal?: AbortSignal;
}

const STOPWORDS = new Set([
  // Spanish
  'a', 'al', 'algo', 'con', 'como', 'cual', 'cuales', 'de', 'del', 'el', 'ella', 'en', 'es', 'esa',
  'ese', 'eso', 'esta', 'este', 'esto', 'hay', 'la', 'las', 'le', 'lo', 'los', 'me', 'mi', 'mis',
  'no', 'o', 'para', 'pero', 'por', 'que', 'quiero', 'se', 'si', 'sin', 'sobre', 'su', 'sus',
  'te', 'tu', 'un', 'una', 'uno', 'unos', 'y', 'ya',
  // English
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'for', 'from', 'get', 'how',
  'in', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'please', 'show', 'that', 'the', 'this', 'to',
  'what', 'with',
]);

/** Curated bilingual domain synonym map so indirect/natural phrasing matches the right tool prefix. */
const PREFIX_SYNONYMS: ReadonlyArray<[prefix: string, terms: string]> = [
  ['homelab.', 'servidor server docker contenedor contenedores logs salud endpoints latencia red dns adguard bloqueo metricas cpu ram disco temperatura gpu vram backup'],
  ['host.', 'servidor host sistema reiniciar servicio restart backup respaldo restic apt paquetes actualizaciones upgrade'],
  ['system.', 'api salud health hora fecha reloj dia tiempo actual'],
  ['ai.', 'ia llm modelo modelos proveedor proveedores ollama cloud tokens uso costo presupuesto'],
  ['web.', 'internet buscar busqueda pagina sitio web url leer articulo noticias actualidad investigar'],
  ['git.', 'repositorio repo local archivos codigo commit commits diff cambios rama branch historial'],
  ['github.', 'github repo repositorios fijados pineados pinned estrellas stars issue issues pull request pr workflow actions ci'],
  ['memory.', 'memoria recuerdo recuerdos recordar memoriza olvidar guarda hecho dato personal preferencia'],
  ['reminder.', 'recordatorio recordatorios alarma alarmas acordame avisame pendiente pendientes completar borrar'],
  ['knowledge.', 'conocimiento rag nota notas documento documentos base mapa mental grafo navegar buscar'],
  ['notion.', 'notion pagina paginas subpagina base datos wiki workspace archivar bloques markdown'],
  ['drive.', 'google drive gdrive nube archivos carpeta carpetas documento documentos sheets docs mi unidad pdf'],
  ['productivity.', 'proyecto proyectos tarea tareas subtarea kanban tablero nota notas agenda mi dia pendientes trabajo organizar'],
  ['automation.', 'automatizacion automatizaciones rutina rutinas programada programar cron horario silencioso recurrente diario semanal'],
  ['home.calendar_', 'calendario google calendar evento eventos reunion agenda fecha'],
  ['home.', 'domotica casa hogar home assistant luz luces lampara iluminar iluminacion oscuro comedor living cuarto habitacion enchufe aire clima ventilador termostato escena script tele tv samsung'],
  ['media.', 'multimedia pelicula peliculas serie series capitulo episodio temporada jellyfin radarr sonarr descarga descargar descargando torrent bajar bajando avance progreso cola cancelar tv reproducir'],
  ['spotify.', 'spotify musica cancion canciones album artista playlist tema escuchar reproducir pausa volumen dispositivos parlante'],
  ['gaming.', 'gaming juego juegos jugar steam pcsx2 modo juego emulador hdmi'],
  ['vision.', 'camara webcam usb mirar ver observar lente foto imagen snapshot escritorio pantalla'],
  ['notify.', 'notificacion notificar avisar avisame alerta mensaje ntfy push'],
  ['tools.', 'descubrir buscar herramienta herramientas capacidad capacidades'],
];

/** Specific tool-level synonyms so high-value tools outrank generic siblings in the same prefix. */
const TOOL_SYNONYMS: Readonly<Record<string, string>> = {
  'home.call_service': 'iluminar encender prender apagar regular dimmer brillo luz luces lampara dispositivo comedor living cuarto',
  'media.status': 'cuanto falta progreso avance torrent bajar bajando descargando cola estado descargas',
  'productivity.agenda': 'compromisos semana hoy manana calendario eventos agenda pendientes organizar plan',
  'productivity.create_task':
    'crear nueva agregar agregame anadir anotar anotame tarea tareas subtarea pendiente pendientes to-do todo backlog tablero kanban hacer',
  'productivity.list_tasks':
    'listar ver mostrar consultar buscar tareas pendientes hechas abiertas backlog tablero kanban',
  'productivity.update_task':
    'editar modificar actualizar cambiar completar terminar marcar hecha estado prioridad vencimiento tarea',
  'productivity.delete_task': 'eliminar borrar quitar sacar suprimir tarea',
  'productivity.create_project': 'crear nuevo agregar proyecto proyectos iniciativa',
  'productivity.list_projects': 'listar ver mostrar proyectos disponibles existentes',
  'productivity.create_note': 'crear nueva guardar anotar nota notas apunte apuntes markdown',
  'productivity.list_notes': 'listar ver buscar notas apuntes',
  'automation.create': 'crear nueva programar configurar automatizacion rutina cron diario semanal',
  'reminder.create': 'crear nuevo recordar recordame acordame avisame alarma recordatorio',
  'memory.remember': 'recordar memorizar guardar dato preferencia hecho memoria recuerdo',
  'github.list_workflow_runs': 'ci actions workflow run pipeline build fallo',
  'drive.search': 'archivo pdf documento factura nube carpeta buscar',
  'homelab.metrics_history': 'rendimiento historico historial cpu ram disco gpu temperatura',
  'vision.analyze_snapshot': 'observar mirar ver lente camara webcam usb snapshot',
};

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

function tokenize(value: string): string[] {
  const norm = normalizeText(value);
  const raw = norm.split(/[^a-z0-9]+/).filter(Boolean);
  const tokens: string[] = [];
  for (const tok of raw) {
    if (tok.length < 2) continue;
    if (STOPWORDS.has(tok)) continue;
    tokens.push(tok);
  }
  return tokens;
}

function charTrigrams(text: string): Set<string> {
  const compact = normalizeText(text).replace(/[^a-z0-9]+/g, ' ').trim();
  const grams = new Set<string>();
  if (compact.length < 3) {
    if (compact.length > 0) grams.add(compact);
    return grams;
  }
  for (let i = 0; i <= compact.length - 3; i++) {
    grams.add(compact.slice(i, i + 3));
  }
  return grams;
}

function diceSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const gram of a) {
    if (b.has(gram)) intersection += 1;
  }
  return (2 * intersection) / (a.size + b.size);
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, raw));
}

const ENTITY_INTENT_BOOSTS: ReadonlyArray<{ pattern: RegExp; toolToken: string }> = [
  { pattern: /\b(?:tarea|tareas|subtarea|subtareas|to-do|todo|un pendiente|nuevo pendiente|en pendientes|backlog)\b/, toolToken: 'task' },
  { pattern: /\b(?:proyecto|proyectos)\b/, toolToken: 'project' },
  { pattern: /\b(?:nota|notas|apunte|apuntes)\b/, toolToken: 'note' },
  { pattern: /\b(?:recordatorio|recordatorios|recordadorio|recordadorios|alarma|alarmas)\b/, toolToken: 'reminder.' },
  { pattern: /\b(?:automatizacion|automatizaciones|rutina|rutinas)\b/, toolToken: 'automation.' },
  { pattern: /\b(?:calendario|evento|eventos|reunion|reuniones)\b/, toolToken: 'calendar' },
];

const CREATE_ACTION_RE = /\b(?:crea|creame|crear|agrega|agregame|agregale|agregar|anade|anadir|nueva|nuevo|anota|anotame)\b/;

function synonymsForTool(toolId: string): string {
  const parts: string[] = [];
  for (const [prefix, terms] of PREFIX_SYNONYMS) {
    if (prefix === 'home.' && toolId.startsWith('home.calendar_')) continue;
    if (toolId.startsWith(prefix)) parts.push(terms);
  }
  const specific = TOOL_SYNONYMS[toolId];
  if (specific) parts.push(specific);
  return parts.join(' ');
}

function buildToolSearchText(tool: Pick<ToolDefinition, 'id' | 'description' | 'parameters'>): string {
  const idParts = tool.id.replace(/[._]/g, ' ');
  const paramLines: string[] = [];
  for (const [name, schema] of Object.entries(tool.parameters?.properties ?? {})) {
    const desc = typeof schema.description === 'string' ? schema.description : '';
    paramLines.push(desc ? `${name} ${desc}` : name);
  }
  const synonyms = synonymsForTool(tool.id);
  return [tool.id, idParts, tool.description, paramLines.join(' '), synonyms].filter(Boolean).join(' ');
}

function fingerprintText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

interface CachedToolEntry {
  fingerprint: string;
  vector: number[];
}

/**
 * Local-only hybrid tool retriever (ADR-0030):
 * - Combines cached local embeddings (via EmbeddingService) with lexical BM25 + char-trigram similarity.
 * - Falls back transparently to lexical-only when embeddings are disabled or unavailable.
 * - NEVER widens permissions: always ranks strictly inside the caller-supplied `candidates` list.
 */
@Injectable()
export class SemanticToolRetriever {
  private readonly logger = new Logger(SemanticToolRetriever.name);
  private readonly vectorCache = new Map<string, CachedToolEntry>();
  private readonly textCache = new Map<string, { fingerprint: string; searchText: string; tokens: string[]; trigrams: Set<string> }>();

  constructor(@Optional() private readonly embeddings?: EmbeddingService) {}

  get hasEmbeddings(): boolean {
    return Boolean(this.embeddings?.enabled);
  }

  /** Non-blocking best-effort warm-up of tool embedding vectors into memory. */
  async warmUp(tools: readonly Pick<ToolDefinition, 'id' | 'description' | 'parameters'>[], signal?: AbortSignal): Promise<void> {
    if (!this.embeddings?.enabled || tools.length === 0) return;

    const pending = tools.filter((tool) => {
      const prepared = this.getPrepared(tool);
      const cached = this.vectorCache.get(tool.id);
      return !cached || cached.fingerprint !== prepared.fingerprint;
    });
    if (pending.length === 0) return;

    let idx = 0;
    const worker = async () => {
      while (idx < pending.length) {
        if (signal?.aborted) return;
        const tool = pending[idx++];
        if (!tool) return;
        await this.ensureEmbedding(tool, signal);
      }
    };

    try {
      const workers = Array.from({ length: Math.min(WARMUP_CONCURRENCY, pending.length) }, () => worker());
      await Promise.allSettled(workers);
      this.logger.log(`Warmed semantic tool cache (${this.vectorCache.size}/${tools.length} vectors).`);
    } catch (error) {
      this.logger.warn(`Tool embedding warm-up skipped: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }

  async retrieve<T extends Pick<ToolDefinition, 'id' | 'description' | 'parameters'>>(
    query: string,
    candidates: readonly T[],
    options: RetrieveToolsOptions = {},
  ): Promise<RetrievedToolCandidate<T>[]> {
    const limit = options.skipCap
      ? Math.max(1, candidates.length)
      : Math.max(1, Math.min(MAX_TOTAL_STAGE_TOOLS, options.limit ?? DEFAULT_OFFERED_TOOL_CAP));
    const minScore = options.minScore ?? 0;
    const domainFilter = options.domain ? normalizeText(options.domain).replace(/\.+$/, '') : undefined;

    const domainFiltered = domainFilter
      ? candidates.filter((t) => normalizeText(t.id).startsWith(`${domainFilter}.`) || normalizeText(t.id) === domainFilter)
      : [...candidates];
    // Fall back to the full permitted pool when a model guesses a non-prefix domain name (e.g. "tareas" / "task").
    const pool = domainFiltered.length > 0 ? domainFiltered : [...candidates];
    if (pool.length === 0) return [];

    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return pool.slice(0, limit).map((tool) => ({ tool, score: 0, source: 'lexical' as const }));
    }

    const lexicalScores = this.computeLexicalScores(trimmedQuery, pool);

    // Try local semantic embeddings when configured; degrade safely to lexical on any failure/null.
    let queryVector: number[] | null = null;
    if (this.embeddings?.enabled) {
      try {
        const embedded = await this.embeddings.embed(trimmedQuery, options.signal);
        queryVector = embedded?.vector ?? null;
      } catch {
        queryVector = null;
      }
    }

    const scored: RetrievedToolCandidate<T>[] = [];
    for (let i = 0; i < pool.length; i++) {
      const tool = pool[i]!;
      const lexical = lexicalScores[i] ?? 0;
      let score = lexical;
      let source: RetrievalSource = 'lexical';

      if (queryVector) {
        const prepared = this.getPrepared(tool);
        const cached = this.vectorCache.get(tool.id);
        const toolVector = cached && cached.fingerprint === prepared.fingerprint ? cached.vector : null;
        if (toolVector) {
          const sem = cosineSimilarity(queryVector, toolVector);
          score = SEMANTIC_WEIGHT * sem + LEXICAL_WEIGHT * lexical;
          source = lexical > 0 ? 'hybrid' : 'semantic';
        }
      }

      if (score >= minScore) {
        scored.push({
          tool,
          score: Math.round(score * 10_000) / 10_000,
          source,
        });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.tool.id.localeCompare(b.tool.id));
    return scored.slice(0, limit);
  }

  /** Direct vector-cache hook for deterministic unit tests. */
  setCachedVector(tool: Pick<ToolDefinition, 'id' | 'description' | 'parameters'>, vector: number[]): void {
    const prepared = this.getPrepared(tool);
    this.vectorCache.set(tool.id, { fingerprint: prepared.fingerprint, vector });
  }

  private async ensureEmbedding(
    tool: Pick<ToolDefinition, 'id' | 'description' | 'parameters'>,
    signal?: AbortSignal,
  ): Promise<number[] | null> {
    if (!this.embeddings?.enabled) return null;
    const prepared = this.getPrepared(tool);
    const cached = this.vectorCache.get(tool.id);
    if (cached && cached.fingerprint === prepared.fingerprint) return cached.vector;
    try {
      const result = await this.embeddings.embed(prepared.searchText, signal);
      if (!result) return null;
      this.vectorCache.set(tool.id, { fingerprint: prepared.fingerprint, vector: result.vector });
      return result.vector;
    } catch {
      return null;
    }
  }

  private getPrepared(tool: Pick<ToolDefinition, 'id' | 'description' | 'parameters'>) {
    const searchText = buildToolSearchText(tool);
    const fingerprint = fingerprintText(searchText);
    const existing = this.textCache.get(tool.id);
    if (existing && existing.fingerprint === fingerprint) return existing;
    const prepared = {
      fingerprint,
      searchText,
      tokens: tokenize(searchText),
      trigrams: charTrigrams(searchText),
    };
    this.textCache.set(tool.id, prepared);
    return prepared;
  }

  private computeLexicalScores<T extends Pick<ToolDefinition, 'id' | 'description' | 'parameters'>>(
    query: string,
    pool: readonly T[],
  ): number[] {
    const queryTokens = tokenize(query);
    const queryTrigrams = charTrigrams(query);
    const queryNorm = normalizeText(query);

    const docs = pool.map((tool) => this.getPrepared(tool));
    const avgDocLen = docs.reduce((acc, d) => acc + d.tokens.length, 0) / Math.max(1, docs.length);
    const docFreq = new Map<string, number>();

    for (const qTok of new Set(queryTokens)) {
      let count = 0;
      for (const doc of docs) {
        if (doc.tokens.includes(qTok) || doc.tokens.some((dt) => dt.length >= 4 && qTok.length >= 4 && (dt.startsWith(qTok.slice(0, 4)) || qTok.startsWith(dt.slice(0, 4))))) {
          count += 1;
        }
      }
      docFreq.set(qTok, count);
    }

    const rawBm25: number[] = [];
    const trigramScores: number[] = [];
    const exactIdBoosts: number[] = [];
    const N = docs.length;

    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i]!;
      const toolIdNorm = normalizeText(pool[i]!.id);
      const tfMap = new Map<string, number>();
      for (const t of doc.tokens) {
        tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
      }

      let bm25 = 0;
      for (const qTok of queryTokens) {
        let tf = tfMap.get(qTok) ?? 0;
        if (tf === 0 && qTok.length >= 4) {
          const stem = qTok.slice(0, 4);
          for (const [docTok, count] of tfMap.entries()) {
            if (docTok.length >= 4 && docTok.startsWith(stem)) {
              tf += count * 0.65;
            }
          }
        }
        if (tf === 0) continue;
        const df = docFreq.get(qTok) ?? 1;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const denom = tf + BM25_K1 * (1 - BM25_B + BM25_B * (doc.tokens.length / Math.max(1, avgDocLen)));
        bm25 += idf * ((tf * (BM25_K1 + 1)) / denom);
      }

      rawBm25.push(bm25);
      trigramScores.push(diceSimilarity(queryTrigrams, doc.trigrams));
      exactIdBoosts.push(queryNorm.includes(toolIdNorm) ? 0.35 : 0);
    }

    const maxBm25 = Math.max(...rawBm25, 0);
    const wantsCreate = CREATE_ACTION_RE.test(queryNorm);
    const activeEntityTokens = ENTITY_INTENT_BOOSTS.filter((b) => b.pattern.test(queryNorm)).map((b) => b.toolToken);
    return docs.map((_, i) => {
      const idNorm = normalizeText(pool[i]!.id);
      const normBm25 = maxBm25 > 0 ? rawBm25[i]! / maxBm25 : 0;
      const tri = trigramScores[i]!;
      let boost = exactIdBoosts[i]!;
      for (const token of activeEntityTokens) {
        if (idNorm.includes(token)) boost += 0.22;
      }
      if (wantsCreate && (idNorm.includes('.create_') || idNorm.endsWith('.create'))) {
        boost += 0.18;
      }
      return Math.min(1, 0.72 * normBm25 + 0.28 * Math.min(1, tri * 2.5) + boost);
    });
  }
}
