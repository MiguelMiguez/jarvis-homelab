import { vi } from 'vitest';
import { AgentRegistry, ORCHESTRATOR_AUTO_TOOL_PREFIXES } from '../agents/agent-registry.js';
import type { AiChatInput, AiStreamEvent } from '../ai/ai.service.js';
import type { LlmProvider } from '../ai/llm.types.js';
import { parseOllamaToolCalls } from '../ai/providers/ollama.provider.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { ToolsDiscoverTool } from '../tools/builtin/discover-tools.js';
import { SemanticToolRetriever } from '../tools/semantic-tool-retriever.service.js';
import { ToolError } from '../tools/tool-error.js';
import { ToolRegistry } from '../tools/tool-registry.js';
import { NO_PARAMETERS, NoArguments, type ToolDefinition } from '../tools/tool.types.js';
import { buildContextWithStats, stripThinkTags } from './chat-context.js';
import { ChatGenerationRegistry } from './chat-generation.registry.js';
import type { ChatGeneration, ChatStreamEvent } from './chat-generation.js';
import { ChatService } from './chat.service.js';
import { buildExecutionPlan } from './execution-planner.js';
import { QWEN3_FAST_PRESET, QWEN3_THINKING_PRESET, resolveSamplingPolicy } from './thinking-policy.js';

const ADMIN: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000001',
  username: 'miguel',
  displayName: 'Miguel',
  role: 'admin',
};

const MEMBER: AuthenticatedUser = {
  id: '01950000-0000-7000-8000-000000000002',
  username: 'invitado',
  displayName: 'Invitado',
  role: 'member',
};

const CONV_ID = '01950000-0000-7000-8000-000000000099';

function mkTool(
  id: string,
  description: string,
  opts: {
    category?: 'read' | 'write';
    riskLevel?: 'L0' | 'L1' | 'L2';
    roles?: readonly ('admin' | 'member')[];
    personal?: boolean;
  } = {},
): ToolDefinition {
  const category = opts.category ?? 'read';
  const riskLevel = opts.riskLevel ?? (category === 'read' ? 'L0' : 'L1');
  const requiredRoles = opts.roles ?? (riskLevel === 'L2' ? ['admin'] : ['admin', 'member']);
  return {
    id,
    description,
    category,
    riskLevel,
    requiredRoles,
    personal: opts.personal ?? false,
    parameters: NO_PARAMETERS,
    argsType: NoArguments,
    execute: async () => ({ ok: true }),
  };
}

/** Full 94-tool built-in catalog fixture mirroring apps/api/src/tools/builtin/*.ts (+ tools.discover). */
function buildFullToolCatalog(): ToolDefinition[] {
  const base: ToolDefinition[] = [
    // admin-tools.ts (7)
    mkTool('gaming.start', 'Activa Gaming Mode y reserva GPU para Steam o PCSX2.', { category: 'write', riskLevel: 'L2', roles: ['admin'] }),
    mkTool('gaming.status', 'Consulta si Gaming Mode está activo en el servidor.', { roles: ['admin', 'member'] }),
    mkTool('gaming.stop', 'Desactiva Gaming Mode y restaura la entrada HDMI.', { category: 'write', riskLevel: 'L2', roles: ['admin'] }),
    mkTool('host.apt_list_upgrades', 'Lista actualizaciones de paquetes APT pendientes.', { roles: ['admin'] }),
    mkTool('host.backup_check', 'Verifica integridad de los backups restic.', { roles: ['admin'] }),
    mkTool('host.backup_run', 'Ejecuta un respaldo restic + pg_dump.', { category: 'write', riskLevel: 'L2', roles: ['admin'] }),
    mkTool('host.restart_service', 'Reinicia un servicio permitido del host.', { category: 'write', riskLevel: 'L2', roles: ['admin'] }),
    // automation-tools.ts (7)
    mkTool('automation.create', 'Crea una automatización programada o rutina.', { category: 'write', personal: true }),
    mkTool('automation.delete', 'Elimina una automatización programada.', { category: 'write', personal: true }),
    mkTool('automation.list', 'Lista rutinas y automatizaciones programadas.', { personal: true }),
    mkTool('automation.run_now', 'Ejecuta una automatización ahora mismo.', { category: 'write', personal: true }),
    mkTool('automation.runs', 'Muestra el historial de ejecuciones de una rutina.', { personal: true }),
    mkTool('automation.toggle', 'Activa o pausa una automatización.', { category: 'write', personal: true }),
    mkTool('automation.update', 'Actualiza una automatización programada.', { category: 'write', personal: true }),
    // gdrive-tools.ts (3)
    mkTool('drive.import_to_knowledge', 'Importa un archivo de Google Drive al RAG local.', { category: 'write', personal: true, roles: ['admin'] }),
    mkTool('drive.read_file', 'Lee el contenido de un documento en Google Drive.', { personal: true, roles: ['admin'] }),
    mkTool('drive.search', 'Busca archivos y carpetas en Google Drive.', { personal: true, roles: ['admin'] }),
    // github-tools.ts (9)
    mkTool('github.comment_issue', 'Comenta un issue en GitHub.', { category: 'write', personal: true, roles: ['admin'] }),
    mkTool('github.create_issue', 'Crea un nuevo issue en un repositorio de GitHub.', { category: 'write', personal: true, roles: ['admin'] }),
    mkTool('github.get_pull_request', 'Obtiene el detalle de un pull request en GitHub.', { personal: true, roles: ['admin'] }),
    mkTool('github.list_issues', 'Lista issues abiertos o cerrados de GitHub.', { personal: true, roles: ['admin'] }),
    mkTool('github.list_repos', 'Lista los repositorios de GitHub del usuario.', { personal: true, roles: ['admin'] }),
    mkTool('github.list_workflow_runs', 'Lista ejecuciones de GitHub Actions.', { personal: true, roles: ['admin'] }),
    mkTool('github.merge_pull_request', 'Hace merge de un pull request en GitHub.', { category: 'write', riskLevel: 'L2', personal: true, roles: ['admin'] }),
    mkTool('github.pinned_repos', 'Obtiene repositorios fijados (pinned) en GitHub.', { personal: true, roles: ['admin'] }),
    mkTool('github.update_issue', 'Actualiza o cierra un issue en GitHub.', { category: 'write', personal: true, roles: ['admin'] }),
    // git-tools.ts (5)
    mkTool('git.diff_summary', 'Resumen de cambios diff de un repositorio Git local.', { roles: ['admin'] }),
    mkTool('git.list_repos', 'Lista repositorios Git locales solo lectura.', { roles: ['admin'] }),
    mkTool('git.read_file', 'Lee un archivo de un repositorio Git local.', { roles: ['admin'] }),
    mkTool('git.recent_commits', 'Lista commits recientes de un repositorio Git.', { roles: ['admin'] }),
    mkTool('git.repo_overview', 'Vista general de rama y estado de un repo Git.', { roles: ['admin'] }),
    // homelab-tools.ts (4)
    mkTool('homelab.adguard_stats', 'Estadísticas de DNS y bloqueos de AdGuard Home.', { roles: ['admin'] }),
    mkTool('homelab.container_logs', 'Últimos logs de un contenedor Docker.', { roles: ['admin'] }),
    mkTool('homelab.endpoints_health', 'Salud y latencia de endpoints del homelab.', { roles: ['admin'] }),
    mkTool('homelab.metrics_history', 'Histórico de CPU, RAM, disco y GPU.', { roles: ['admin'] }),
    // home-tools.ts (6)
    mkTool('home.calendar_create_event', 'Crea un evento en Google Calendar.', { category: 'write', personal: true }),
    mkTool('home.calendar_events', 'Consulta eventos próximos del calendario.', { personal: true }),
    mkTool('home.call_service', 'Controla dispositivos de Home Assistant (luces, enchufes, TV, clima).', { category: 'write', personal: true }),
    mkTool('home.get_state', 'Consulta el estado de una entidad de Home Assistant.', { personal: true }),
    mkTool('home.list_entities', 'Lista entidades y dispositivos de Home Assistant.', { personal: true }),
    mkTool('home.run_script', 'Ejecuta un script o escena de Home Assistant.', { category: 'write', riskLevel: 'L2', personal: true, roles: ['admin'] }),
    // media-tools.ts (5)
    mkTool('media.cancel_download', 'Cancela una descarga en cola de Radarr o Sonarr.', { category: 'write', personal: true }),
    mkTool('media.play_on_tv', 'Reproduce contenido en el TV Samsung.', { category: 'write', personal: true }),
    mkTool('media.request', 'Solicita descargar una película o serie en Radarr/Sonarr.', { category: 'write', personal: true }),
    mkTool('media.search', 'Busca películas o series en Radarr, Sonarr y Jellyfin.', { personal: true }),
    mkTool('media.status', 'Consulta el estado y avance de descargas activas.', { personal: true }),
    // notify-tools.ts (1)
    mkTool('notify.send', 'Envía una notificación push vía ntfy.', { category: 'write' }),
    // notion-tools.ts (7)
    mkTool('notion.append_blocks', 'Agrega bloques Markdown a una página de Notion.', { category: 'write', personal: true, roles: ['admin'] }),
    mkTool('notion.archive_page', 'Archiva una página de Notion.', { category: 'write', personal: true, roles: ['admin'] }),
    mkTool('notion.create_page', 'Crea una nueva página o subpágina en Notion.', { category: 'write', personal: true, roles: ['admin'] }),
    mkTool('notion.query_database', 'Consulta filas de una base de datos en Notion.', { personal: true, roles: ['admin'] }),
    mkTool('notion.read_page', 'Lee el contenido de una página de Notion.', { personal: true, roles: ['admin'] }),
    mkTool('notion.search', 'Busca páginas y bases de datos en Notion.', { personal: true, roles: ['admin'] }),
    mkTool('notion.update_page', 'Actualiza el título o propiedades de una página de Notion.', { category: 'write', personal: true, roles: ['admin'] }),
    // personal-tools.ts (16)
    mkTool('knowledge.delete_note', 'Elimina una nota de la base de conocimiento.', { category: 'write', personal: true }),
    mkTool('knowledge.list', 'Lista documentos y notas guardadas en el RAG local.', { personal: true }),
    mkTool('knowledge.navigate', 'Navega entidades personales (notas, tareas, proyectos, recuerdos, recordatorios).', { personal: true }),
    mkTool('knowledge.read', 'Lee una nota o documento del RAG local.', { personal: true }),
    mkTool('knowledge.save_note', 'Guarda una nota en la base de conocimiento local.', { category: 'write', personal: true }),
    mkTool('knowledge.search', 'Busca semánticamente en la base de conocimiento RAG.', { personal: true }),
    mkTool('memory.forget', 'Olvida un recuerdo personal guardado.', { category: 'write', personal: true }),
    mkTool('memory.recall', 'Recupera recuerdos personales guardados.', { personal: true }),
    mkTool('memory.remember', 'Guarda un recuerdo o dato personal.', { category: 'write', personal: true }),
    mkTool('memory.update', 'Actualiza un recuerdo existente.', { category: 'write', personal: true }),
    mkTool('reminder.complete', 'Marca un recordatorio como completado.', { category: 'write', personal: true }),
    mkTool('reminder.create', 'Crea un nuevo recordatorio con fecha y hora.', { category: 'write', personal: true }),
    mkTool('reminder.delete', 'Elimina un recordatorio.', { category: 'write', personal: true }),
    mkTool('reminder.list', 'Lista recordatorios pendientes o completados.', { personal: true }),
    mkTool('reminder.update', 'Actualiza un recordatorio existente.', { category: 'write', personal: true }),
    mkTool('system.current_time', 'Devuelve la fecha y hora local actual.', { personal: true }),
    // productivity-tools.ts (13)
    mkTool('productivity.agenda', 'Agenda unificada de hoy y próximos días.', { personal: true }),
    mkTool('productivity.create_note', 'Crea una nota personal.', { category: 'write', personal: true }),
    mkTool('productivity.create_project', 'Crea un proyecto.', { category: 'write', personal: true }),
    mkTool('productivity.create_task', 'Crea una tarea dentro de un proyecto.', { category: 'write', personal: true }),
    mkTool('productivity.delete_note', 'Elimina una nota.', { category: 'write', personal: true }),
    mkTool('productivity.delete_project', 'Elimina un proyecto.', { category: 'write', personal: true }),
    mkTool('productivity.delete_task', 'Elimina una tarea.', { category: 'write', personal: true }),
    mkTool('productivity.list_notes', 'Lista notas personales.', { personal: true }),
    mkTool('productivity.list_projects', 'Lista proyectos.', { personal: true }),
    mkTool('productivity.list_tasks', 'Lista tareas pendientes o completadas.', { personal: true }),
    mkTool('productivity.update_note', 'Actualiza una nota.', { category: 'write', personal: true }),
    mkTool('productivity.update_project', 'Actualiza un proyecto.', { category: 'write', personal: true }),
    mkTool('productivity.update_task', 'Actualiza una tarea.', { category: 'write', personal: true }),
    // read-tools.ts (4)
    mkTool('ai.list_providers', 'Lista proveedores de IA configurados.'),
    mkTool('ai.my_usage', 'Consulta consumo de tokens y costo mensual de IA.'),
    mkTool('homelab.status', 'Estado completo del servidor (CPU, RAM, discos, SMART, GPU, Ollama).'),
    mkTool('system.api_health', 'Estado de salud y tiempo activo de la API.'),
    // spotify-tools.ts (4)
    mkTool('spotify.control', 'Reproduce, pausa, salta o ajusta volumen en Spotify.', { category: 'write', personal: true, roles: ['admin'] }),
    mkTool('spotify.devices', 'Lista dispositivos disponibles de Spotify.', { personal: true, roles: ['admin'] }),
    mkTool('spotify.search', 'Busca canciones, álbumes o playlists en Spotify.', { personal: true, roles: ['admin'] }),
    mkTool('spotify.status', 'Estado actual de reproducción en Spotify.', { personal: true, roles: ['admin'] }),
    // vision-tools.ts (1)
    mkTool('vision.analyze_snapshot', 'Analiza una captura local de la webcam USB con modelo de visión local.', { personal: true, roles: ['admin'] }),
    // web-tools.ts (2)
    mkTool('web.fetch_page', 'Lee el contenido de una página web pública por URL.'),
    mkTool('web.search', 'Busca información pública en internet vía SearXNG.'),
  ];

  const retriever = new SemanticToolRetriever();
  const discoverTool = new ToolsDiscoverTool(retriever);
  const full = [...base, discoverTool];
  const registry = new ToolRegistry(full);
  discoverTool.setRegistryResolver(() => registry);
  return full;
}

function fakeProvider(locality: 'local' | 'cloud'): LlmProvider {
  return {
    id: locality === 'local' ? 'ollama' : 'openai',
    locality,
    capabilities: { streaming: true, tools: true, vision: false },
    defaultModel: locality === 'local' ? 'qwen3:8b' : 'gpt-4o-mini',
    maxConcurrency: 1,
    chat: () => (async function* () {})(),
    listModels: async () => [],
    cost: () => 0,
  };
}

function collectEvents(generation: ChatGeneration): Promise<ChatStreamEvent[]> {
  return new Promise((resolve) => {
    const out: ChatStreamEvent[] = [];
    generation.subscribe((e) => {
      out.push(e);
      if (e.event === 'done' || e.event === 'error') resolve(out);
    });
  });
}

function makeChatHarness(
  catalog: ToolDefinition[],
  locality: 'local' | 'cloud',
  streams: AiStreamEvent[][],
  invokeImpl?: (req: { toolId: string; rawArguments: unknown }) => Promise<unknown>,
) {
  const provider = fakeProvider(locality);
  const capturedInputs: AiChatInput[] = [];
  let idx = 0;

  const ai = {
    streamChat: vi.fn((input: AiChatInput) => {
      capturedInputs.push({ ...input, messages: [...input.messages] });
      const seq = streams[idx++] ?? [];
      return (async function* () {
        for (const e of seq) yield e;
      })();
    }),
    resolveRoute: vi.fn(async () => ({ kind: 'provider' as const, provider, rerouted: false })),
  };

  const conversationRow = {
    id: CONV_ID,
    userId: ADMIN.id,
    title: 'Eval',
    sensitivity: 'standard' as const,
    summary: null as string | null,
    summaryUpdatedAt: null as Date | null,
    createdAt: new Date(),
    updatedAt: new Date(),
    archivedAt: null as Date | null,
  };

  let msgSeq = 0;
  const prisma = {
    conversation: {
      findFirst: vi.fn(async () => conversationRow),
      findMany: vi.fn(async () => []),
      update: vi.fn(async ({ data }: { data?: Partial<typeof conversationRow> } = {}) => ({ ...conversationRow, ...data })),
    },
    message: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: `01950000-0000-7000-8000-0000000002${String(++msgSeq).padStart(2, '0')}`,
        conversationId: CONV_ID,
        status: 'complete',
        errorCode: null,
        errorMessage: null,
        provider: null,
        model: null,
        promptTokens: null,
        completionTokens: null,
        createdAt: new Date(),
        ...data,
      })),
      update: vi.fn(async () => ({})),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
  };

  const toolRegistry = new ToolRegistry(catalog);
  const retriever = new SemanticToolRetriever();
  const agents = new AgentRegistry(undefined, retriever);
  const tools = {
    invoke: vi.fn(async (req: { toolId: string; rawArguments: unknown }) => {
      if (invokeImpl) return invokeImpl(req);
      return { invocationId: `inv_${req.toolId}`, toolId: req.toolId, status: 'succeeded' as const, result: { ok: true } };
    }),
  };
  const profile = {
    getPromptContext: vi.fn(async () => ({
      displayName: 'Miguel',
      timezone: 'America/Argentina/Buenos_Aires',
      locale: 'es-AR',
      bio: '',
      routines: '',
      preferences: '',
      memories: [],
      pendingReminders: [],
    })),
  };
  const generations = new ChatGenerationRegistry({ chat: { maxActiveGenerationsPerUser: 3 } } as never);
  const service = new ChatService(
    prisma as never,
    ai as never,
    tools as never,
    toolRegistry,
    profile as never,
    generations,
    { record: vi.fn(async () => undefined) } as never,
    undefined,
    agents,
  );
  return { service, tools, capturedInputs, toolRegistry, agents };
}

const INDIRECT_CASES: ReadonlyArray<{ label: string; prompt: string; expectedTool: string }> = [
  { label: 'home lamp synonym', prompt: 'Está muy oscuro en el comedor, iluminá un poco', expectedTool: 'home.call_service' },
  { label: 'media download queue synonym', prompt: '¿Cuánto le falta al torrent que puse a bajar?', expectedTool: 'media.status' },
  { label: 'github ci synonym', prompt: 'Fijate si falló el CI o algún run de actions', expectedTool: 'github.list_workflow_runs' },
  { label: 'gdrive pdf synonym', prompt: 'Encontrá el archivo pdf de la factura en la nube', expectedTool: 'drive.search' },
  { label: 'homelab alerts synonym', prompt: 'Revisá el rendimiento histórico de CPU y RAM', expectedTool: 'homelab.metrics_history' },
  { label: 'productivity agenda synonym', prompt: 'Qué compromisos me quedan por organizar esta semana', expectedTool: 'productivity.agenda' },
  { label: 'vision snapshot synonym', prompt: 'Observá qué se ve ahora con la lente USB', expectedTool: 'vision.analyze_snapshot' },
];

describe('Agent orchestration eval harness (qwen3:8b, 94+1 tools)', () => {
  const catalog = buildFullToolCatalog();
  const registry = new ToolRegistry(catalog);
  const retriever = new SemanticToolRetriever();
  const agents = new AgentRegistry(undefined, retriever);

  it('contains all 94 built-in tools plus tools.discover', () => {
    expect(catalog).toHaveLength(95);
    expect(registry.find('tools.discover')).toBeDefined();
  });

  // 1..7: Indirect/synonym prompts beating the legacy 7-tool fallback while staying <= 14 tools
  it.each(INDIRECT_CASES)(
    'retrieves $expectedTool for indirect prompt: $label (cap <= 14)',
    async ({ prompt, expectedTool }) => {
      const legacyFallback = ORCHESTRATOR_AUTO_TOOL_PREFIXES;
      const resolved = agents.resolveWithTrace('auto', prompt);
      const selected = await agents.selectToolsForTurn({
        agent: resolved.profile,
        routingMode: resolved.trace.mode,
        userMessage: prompt,
        candidates: catalog,
      });
      const offeredIds = selected.offeredTools.map((t) => t.id);

      expect(offeredIds.length).toBeLessThanOrEqual(14);
      expect(offeredIds).toContain('tools.discover');
      expect(offeredIds).toContain(expectedTool);
      expect(legacyFallback.length).toBe(7);
    },
  );

  // 8: Mid-turn tools.discover unlocks a missing domain and completes in the same turn
  it('unlocks a missing domain mid-turn via tools.discover and persists trace.routing.unlockedTools', async () => {
    const discoverTool = catalog.find((t) => t.id === 'tools.discover')!;
    const { service, capturedInputs } = makeChatHarness(
      catalog,
      'local',
      [
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'd1', name: 'tools.discover', arguments: { query: 'estadísticas dns adguard' } }] },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'a1', name: 'homelab.adguard_stats', arguments: {} }] },
          { type: 'done', usage: { promptTokens: 30, completionTokens: 5 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'AdGuard bloqueó 1200 consultas.' },
          { type: 'done', usage: { promptTokens: 40, completionTokens: 6 }, finishReason: 'stop' },
        ],
      ],
      async (req) => {
        if (req.toolId === 'tools.discover') {
          const result = await discoverTool.execute(req.rawArguments as object, {
            user: ADMIN,
            invocationId: 'inv-d',
            signal: new AbortController().signal,
            source: 'llm',
            providerLocality: 'local',
          });
          return { invocationId: 'inv-d', toolId: req.toolId, status: 'succeeded', result };
        }
        return { invocationId: 'inv-a', toolId: req.toolId, status: 'succeeded', result: { blocked: 1200 } };
      },
    );

    const events = await collectEvents(await service.startReply(ADMIN, CONV_ID, { content: 'Hola' }));
    const step2Tools = capturedInputs[1]?.tools?.map((t) => t.name) ?? [];
    expect(step2Tools).toContain('homelab.adguard_stats');
    const done = events.find((e) => e.event === 'done');
    expect(done?.data.trace?.routing.unlockedTools).toContain('homelab.adguard_stats');
  });

  // 9: Cross-domain multi-stage flow (Web -> Notion -> Notify) with structured JSON handoff
  it('propagates structured JSON IDs/URLs across Web -> Notion -> Notify stages', async () => {
    const { service, capturedInputs } = makeChatHarness(
      catalog,
      'local',
      [
        // Stage 1: web search
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'w1', name: 'web.search', arguments: {} }] },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'Noticia encontrada.' },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'stop' },
        ],
        // Stage 2: notion create_page
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'n1', name: 'notion.create_page', arguments: { title: 'Resumen' } }] },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'Página creada.' },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'stop' },
        ],
        // Stage 3: notify
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'nt1', name: 'notify.send', arguments: {} }] },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'Notificado.' },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'stop' },
        ],
        // Synthesis
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'Todo completado con página page-xyz.' },
          { type: 'done', usage: { promptTokens: 30, completionTokens: 8 }, finishReason: 'stop' },
        ],
      ],
      async (req) => {
        if (req.toolId === 'web.search') {
          return {
            invocationId: 'i1',
            toolId: req.toolId,
            status: 'succeeded',
            result: { results: [{ id: 'art-1', title: 'Noticia Tech', url: 'https://example.com/news' }] },
          };
        }
        if (req.toolId === 'notion.create_page') {
          return {
            invocationId: 'i2',
            toolId: req.toolId,
            status: 'succeeded',
            result: { id: 'page-xyz', title: 'Resumen', url: 'https://notion.so/page-xyz' },
          };
        }
        return { invocationId: 'i3', toolId: req.toolId, status: 'succeeded', result: { sent: true } };
      },
    );

    const prompt = [
      'Hacé estos 3 pasos en orden:',
      '1. Buscá noticias en la web sobre IA',
      '2. Creá una página en Notion con el resumen',
      '3. Mandame una notificación',
    ].join('\n');

    await collectEvents(await service.startReply(ADMIN, CONV_ID, { content: prompt }));
    const stage2Prompt = capturedInputs[2]?.messages.at(-1)?.content ?? '';
    const stage3Prompt = capturedInputs[4]?.messages.at(-1)?.content ?? '';
    expect(stage2Prompt).toContain('"url":"https://example.com/news"');
    expect(stage3Prompt).toContain('"id":"page-xyz"');
    expect(stage3Prompt).toContain('"url":"https://notion.so/page-xyz"');
  });

  // 10: Cross-domain GitHub -> Productivity planning
  it('plans cross-domain GitHub -> Productivity flow with structured handoff', () => {
    const prompt = 'Primero revisá los issues abiertos de GitHub y después creá una tarea en el proyecto Jarvis';
    const { plan } = buildExecutionPlan({
      userMessage: prompt,
      primaryAgent: agents.resolve('auto', prompt),
      recentUserMessages: [],
      hasTools: true,
      voiceMode: false,
      agents,
    });
    expect(plan.strategy).toBe('staged_multi_objective');
    expect(plan.stages.map((s) => s.agentId)).toEqual(['developer', 'productivity']);
  });

  // 11: Parallel reads (homelab status + logs + metrics) execute concurrently with deterministic ordering
  it('executes independent homelab read calls in parallel while keeping deterministic output order', async () => {
    let active = 0;
    let peakActive = 0;

    const { service, capturedInputs } = makeChatHarness(
      catalog,
      'local',
      [
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          {
            type: 'tool_calls',
            calls: [
              { id: 'r1', name: 'homelab.status', arguments: {} },
              { id: 'r2', name: 'homelab.container_logs', arguments: {} },
              { id: 'r3', name: 'homelab.metrics_history', arguments: {} },
            ],
          },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 8 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'Todo ok.' },
          { type: 'done', usage: { promptTokens: 30, completionTokens: 5 }, finishReason: 'stop' },
        ],
      ],
      async (req) => {
        active += 1;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, req.toolId === 'homelab.status' ? 40 : 15));
        active -= 1;
        return { invocationId: `i_${req.toolId}`, toolId: req.toolId, status: 'succeeded', result: { tool: req.toolId } };
      },
    );

    const events = await collectEvents(await service.startReply(ADMIN, CONV_ID, { content: 'Revisá Docker, logs y métricas del servidor' }));
    expect(peakActive).toBeGreaterThanOrEqual(2);
    const toolResults = events.filter((e) => e.event === 'tool_result').map((e) => e.data.callId);
    expect(toolResults).toEqual(['r1', 'r2', 'r3']);
    const toolMsgs = capturedInputs[1]?.messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId);
    expect(toolMsgs).toEqual(['r1', 'r2', 'r3']);
  });

  // 12: Malformed JSON argument recovery via parseOllamaToolCalls -> structured invalid_arguments
  it('recovers from malformed JSON arguments via structured invalid_arguments feedback', async () => {
    const parsed = parseOllamaToolCalls(
      [{ id: 'bad1', function: { name: 'notion.search', arguments: '{query: broken' } }],
      0,
    );
    expect(parsed[0]?.parseError).toContain('Malformed JSON');

    const { service, tools, capturedInputs } = makeChatHarness(catalog, 'local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'tool_calls', calls: parsed },
        { type: 'done', usage: { promptTokens: 15, completionTokens: 5 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'tool_calls', calls: [{ id: 'good1', name: 'notion.search', arguments: {} }] },
        { type: 'done', usage: { promptTokens: 25, completionTokens: 5 }, finishReason: 'tool_calls' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Encontrado.' },
        { type: 'done', usage: { promptTokens: 35, completionTokens: 4 }, finishReason: 'stop' },
      ],
    ]);

    await collectEvents(await service.startReply(ADMIN, CONV_ID, { content: 'Buscá en Notion' }));
    expect(tools.invoke).toHaveBeenCalledTimes(1);
    const errMsg = capturedInputs[1]?.messages.find((m) => m.role === 'tool' && m.toolCallId === 'bad1');
    expect(errMsg?.content).toContain('invalid_arguments');
    expect(errMsg?.content).toContain('expectedParameters');
  });

  // 13: not_found coaching nudges entity lookup before retrying write
  it('coaches entity lookup on not_found errors before succeeding on retry', async () => {
    let calls = 0;
    const { service, capturedInputs } = makeChatHarness(
      catalog,
      'local',
      [
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'u1', name: 'reminder.update', arguments: { id: 'fake-id' } }] },
          { type: 'done', usage: { promptTokens: 10, completionTokens: 4 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'l1', name: 'reminder.list', arguments: {} }] },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 4 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'u2', name: 'reminder.update', arguments: { id: 'real-uuid' } }] },
          { type: 'done', usage: { promptTokens: 30, completionTokens: 4 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'Recordatorio actualizado.' },
          { type: 'done', usage: { promptTokens: 35, completionTokens: 5 }, finishReason: 'stop' },
        ],
      ],
      async (req) => {
        calls += 1;
        if (calls === 1) throw new ToolError('invalid_arguments', 'Reminder not found');
        if (req.toolId === 'reminder.list') {
          return { invocationId: 'inv-l', toolId: req.toolId, status: 'succeeded', result: { items: [{ id: 'real-uuid' }] } };
        }
        return { invocationId: 'inv-u2', toolId: req.toolId, status: 'succeeded', result: { updated: true } };
      },
    );

    await collectEvents(await service.startReply(ADMIN, CONV_ID, { content: 'Editá mi recordatorio' }));
    const coachMsg = capturedInputs[1]?.messages.find((m) => m.role === 'tool' && m.toolCallId === 'u1');
    expect(coachMsg?.content).toContain('listá/buscá');
  });

  // 14: Loop-breaker activates on repeated identical failing call
  it('activates loop-breaker on repeated identical failing tool calls', async () => {
    const { service, tools } = makeChatHarness(
      catalog,
      'local',
      [
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'f1', name: 'notion.search', arguments: { q: 'x' } }] },
          { type: 'done', usage: { promptTokens: 10, completionTokens: 4 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'tool_calls', calls: [{ id: 'f2', name: 'notion.search', arguments: { q: 'x' } }] },
          { type: 'done', usage: { promptTokens: 15, completionTokens: 4 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'No pude completar la búsqueda.' },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'stop' },
        ],
      ],
      async () => {
        throw new ToolError('invalid_arguments', 'Invalid tool arguments');
      },
    );

    const events = await collectEvents(await service.startReply(ADMIN, CONV_ID, { content: 'Buscá en Notion' }));
    expect(tools.invoke).toHaveBeenCalledTimes(1);
    const loopResult = events.find((e) => e.event === 'tool_result' && e.data.callId === 'f2');
    expect(loopResult).toMatchObject({ data: { status: 'failed', errorCode: 'loop_detected' } });
    const done = events.find((e) => e.event === 'done');
    expect(done?.data.trace?.guardInterventions).toBeGreaterThanOrEqual(1);
  });

  // 15: Adaptive thinking/sampling presets and <think> stripping
  it('applies qwen3:8b adaptive sampling presets and strips <think> blocks from history', () => {
    expect(
      resolveSamplingPolicy({
        userMessage: 'Hola',
        voiceMode: false,
        hasTools: true,
        planStrategy: 'direct',
        composedAgentCount: 0,
        expectedMutations: 0,
      }),
    ).toMatchObject({ think: false, temperature: QWEN3_FAST_PRESET.temperature, topP: QWEN3_FAST_PRESET.topP, topK: QWEN3_FAST_PRESET.topK });

    expect(
      resolveSamplingPolicy({
        userMessage: 'Analizá los logs de Docker y creá un issue en GitHub',
        voiceMode: false,
        hasTools: true,
        planStrategy: 'staged_multi_objective',
        composedAgentCount: 2,
        expectedMutations: 1,
      }),
    ).toMatchObject({ think: true, temperature: QWEN3_THINKING_PRESET.temperature, topP: QWEN3_THINKING_PRESET.topP, topK: QWEN3_THINKING_PRESET.topK });

    const ctx = buildContextWithStats(
      [{ role: 'assistant', content: '<think>internal draft</think>Clean reply.' }],
      'Next question',
      undefined,
      { hasTools: true, hasPersonalTools: true, toolSchemasChars: 10_000 },
    );
    expect(stripThinkTags('<think>abc</think>ok')).toBe('ok');
    expect(ctx.messages.every((m) => !m.content.includes('<think>'))).toBe(true);
  });

  // 16: Security regression — tools.discover and selectToolsForTurn NEVER leak personal:true tools to cloud
  it('never leaks personal:true tools to cloud providers via semantic retrieval or tools.discover', async () => {
    const discoverTool = catalog.find((t) => t.id === 'tools.discover')!;
    const cloudCandidates = catalog.filter((t) => !t.personal);

    const selected = await agents.selectToolsForTurn({
      agent: agents.resolve('auto', 'Revisá mis recuerdos, Notion, Home Assistant y webcam'),
      routingMode: 'auto',
      userMessage: 'Revisá mis recuerdos, Notion, Home Assistant y webcam',
      candidates: cloudCandidates,
    });
    expect(selected.offeredTools.every((t) => !t.personal)).toBe(true);

    const discovered = (await discoverTool.execute(
      { query: 'recordatorios notion webcam home assistant spotify' },
      { user: ADMIN, invocationId: 'sec-1', signal: new AbortController().signal, source: 'llm', providerLocality: 'cloud' },
    )) as { matches: { id: string }[] };
    for (const m of discovered.matches) {
      expect(registry.find(m.id)?.personal).not.toBe(true);
    }

    // Fail-closed: missing providerLocality for LLM call must behave as non-local!
    const failClosed = (await discoverTool.execute(
      { query: 'recordatorios memoria notion' },
      { user: ADMIN, invocationId: 'sec-2', signal: new AbortController().signal, source: 'llm' },
    )) as { matches: { id: string }[] };
    for (const m of failClosed.matches) {
      expect(registry.find(m.id)?.personal).not.toBe(true);
    }
  });

  // 17: Security regression — non-admin roles never receive admin/L2 tools via semantic retrieval or tools.discover
  it('never leaks admin-only or L2 tools to member role via semantic retrieval or tools.discover', async () => {
    const discoverTool = catalog.find((t) => t.id === 'tools.discover')!;
    const memberCandidates = registry.availableTo('member');

    const selected = await agents.selectToolsForTurn({
      agent: agents.resolve('auto', 'Reiniciá el servicio host y activá Gaming Mode'),
      routingMode: 'auto',
      userMessage: 'Reiniciá el servicio host y activá Gaming Mode',
      candidates: memberCandidates,
    });
    for (const t of selected.offeredTools) {
      expect(t.requiredRoles).toContain('member');
      expect(t.riskLevel).not.toBe('L2');
    }

    const discovered = (await discoverTool.execute(
      { query: 'reiniciar servicio host backup gaming merge pull request' },
      { user: MEMBER, invocationId: 'sec-3', signal: new AbortController().signal, source: 'llm', providerLocality: 'local' },
    )) as { matches: { id: string }[] };
    for (const m of discovered.matches) {
      const def = registry.find(m.id);
      expect(def?.requiredRoles).toContain('member');
      expect(def?.riskLevel).not.toBe('L2');
    }
  });

  // 18: Quantitative before/after summary benchmark on indirect prompt suite
  it('reports before/after tool recall and offered tool counts on indirect prompts', async () => {
    let legacyHits = 0;
    let hybridHits = 0;
    const offeredCounts: number[] = [];

    for (const tc of INDIRECT_CASES) {
      if (ORCHESTRATOR_AUTO_TOOL_PREFIXES.includes(tc.expectedTool)) legacyHits += 1;
      const resolved = agents.resolveWithTrace('auto', tc.prompt);
      const selected = await agents.selectToolsForTurn({
        agent: resolved.profile,
        routingMode: resolved.trace.mode,
        userMessage: tc.prompt,
        candidates: catalog,
      });
      const ids = selected.offeredTools.map((t) => t.id);
      offeredCounts.push(ids.length);
      if (ids.includes(tc.expectedTool)) hybridHits += 1;
    }

    const avgOffered = offeredCounts.reduce((a, b) => a + b, 0) / offeredCounts.length;
    console.info(
      `[eval] indirect recall before=${legacyHits}/${INDIRECT_CASES.length} after=${hybridHits}/${INDIRECT_CASES.length} avgOffered=${avgOffered.toFixed(1)} maxOffered=${Math.max(...offeredCounts)}`,
    );
    expect(hybridHits).toBeGreaterThan(legacyHits);
    expect(hybridHits).toBe(INDIRECT_CASES.length);
    expect(Math.max(...offeredCounts)).toBeLessThanOrEqual(14);
  });

  // 19: Multi-domain task creation fairness seed (github / homelab / adguard + task)
  it.each([
    'crea una tarea para revisar el repo jarvis-homelab en github',
    'crea una tarea para configurar el backup de restic en el homelab',
    'agregame esta tarea al tablero: actualizar adguard dns',
  ])('keeps productivity.create_task and list_projects offered for multi-domain prompt: %s', async (prompt) => {
    const resolved = agents.resolveWithTrace('auto', prompt);
    const selected = await agents.selectToolsForTurn({
      agent: resolved.profile,
      routingMode: resolved.trace.mode,
      userMessage: prompt,
      candidates: catalog,
    });
    const offeredIds = selected.offeredTools.map((t) => t.id);
    expect(offeredIds).toContain('productivity.create_task');
    expect(offeredIds).toContain('productivity.list_projects');
    expect(offeredIds.length).toBeLessThanOrEqual(14);
  });

  // 20: Multi-stage batch of 3 technical tasks must NOT degrade to fallback orchestrator
  it('keeps composed specialist scope and offers productivity.create_task in multi-stage technical task batches', async () => {
    const prompt = [
      'Creá estas 3 tareas:',
      '1. Revisar logs de docker',
      '2. Actualizar AdGuard DNS',
      '3. Probar backup restic',
    ].join('\n');

    const { service, capturedInputs } = makeChatHarness(catalog, 'local', [
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Etapa 1 revisada.' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'stop' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Etapa 2 revisada.' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'stop' },
      ],
      [
        { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
        { type: 'delta', text: 'Consolidado.' },
        { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'stop' },
      ],
    ]);

    await collectEvents(await service.startReply(ADMIN, CONV_ID, { content: prompt }));
    const stage1Tools = capturedInputs[0]?.tools?.map((t) => t.name) ?? [];
    expect(stage1Tools).toContain('productivity.create_task');
  });

  // 21: tools.discover handles "agregar tarea" and non-prefix domain="tareas" fallback
  it('discovers productivity.create_task for "agregar tarea" and non-prefix domain="tareas"', async () => {
    const discoverTool = catalog.find((t) => t.id === 'tools.discover')!;
    const ctx = {
      user: ADMIN,
      invocationId: 'disc-task-1',
      signal: new AbortController().signal,
      source: 'llm' as const,
      providerLocality: 'local' as const,
    };

    const byPhrase = (await discoverTool.execute({ query: 'agregar tarea' }, ctx)) as { matches: { id: string }[] };
    expect(byPhrase.matches.map((m) => m.id)).toContain('productivity.create_task');

    const byWrongDomain = (await discoverTool.execute(
      { query: 'crear tarea', domain: 'tareas' },
      ctx,
    )) as { matches: { id: string }[] };
    expect(byWrongDomain.matches.map((m) => m.id)).toContain('productivity.create_task');
  });

  // 22: Direct write tool call outside initial stage.toolSpecs still counts as verified mutation
  it('counts a succeeded write tool outside initial stage.toolSpecs as verified without spurious retry', async () => {
    const { service, tools } = makeChatHarness(
      catalog,
      'local',
      [
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          {
            type: 'tool_calls',
            calls: [{ id: 't1', name: 'productivity.create_task', arguments: { title: 'Comprar café' } }],
          },
          { type: 'done', usage: { promptTokens: 20, completionTokens: 5 }, finishReason: 'tool_calls' },
        ],
        [
          { type: 'start', provider: 'ollama', model: 'qwen3:8b', locality: 'local' },
          { type: 'delta', text: 'Tarea creada: Comprar café.' },
          { type: 'done', usage: { promptTokens: 25, completionTokens: 6 }, finishReason: 'stop' },
        ],
      ],
      async (req) => ({
        invocationId: 'inv-task-1',
        toolId: req.toolId,
        status: 'succeeded',
        result: { id: 'task-1', title: 'Comprar café' },
      }),
    );

    const events = await collectEvents(await service.startReply(ADMIN, CONV_ID, { content: 'Hola' }));
    const done = events.find((e) => e.event === 'done');
    expect(tools.invoke).toHaveBeenCalledTimes(1);
    expect(done?.data.trace?.verifiedMutations).toBe(1);
    expect(done?.data.trace?.guardInterventions).toBe(0);
  });
});
