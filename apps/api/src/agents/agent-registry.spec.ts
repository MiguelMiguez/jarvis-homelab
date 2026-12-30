import {
  AGENT_PROFILES,
  AgentRegistry,
  ORCHESTRATOR_AUTO_TOOL_PREFIXES,
  assertValidAgents,
  isFallbackOrchestrator,
} from './agent-registry.js';

describe('AgentRegistry', () => {
  const registry = new AgentRegistry();

  it('validates all built-in specialist profiles', () => {
    expect(() => assertValidAgents(AGENT_PROFILES)).not.toThrow();
    expect(registry.list().length).toBe(AGENT_PROFILES.length);
  });

  it('rejects duplicate ids and invalid maxSteps', () => {
    expect(() => assertValidAgents([AGENT_PROFILES[0]!, AGENT_PROFILES[0]!])).toThrow(/Duplicate/);
    expect(() => assertValidAgents([{ ...AGENT_PROFILES[0]!, maxSteps: 0 }])).toThrow(/maxSteps/);
    expect(() => assertValidAgents([{ ...AGENT_PROFILES[0]!, allowedToolPrefixes: [] }])).toThrow(/prefix/);
  });

  it('returns explicit agent when requested', () => {
    expect(registry.resolve('developer', '¿cómo está el clima?').id).toBe('developer');
    expect(registry.resolve('homelab', 'hola').id).toBe('homelab');
  });

  it('routes deterministically by prompt intent in auto mode', () => {
    expect(registry.resolve('auto', 'Revisá el diff del repositorio jarvis-homelab').id).toBe('developer');
    expect(registry.resolve(undefined, 'Investigá la documentación de https://example.com').id).toBe('research');
    expect(
      registry.resolve('auto', 'Quiero que entres a MiguelMiguez.dev y me digas que es lo que ves.').id,
    ).toBe('research');
    expect(registry.resolve('auto', 'Entrá a miguelmiguez.dev y decime qué ves').id).toBe('research');
    expect(registry.resolve('auto', 'Mandame un mail a test@example.com').id).toBe('orchestrator');
    expect(registry.resolve('auto', 'Revisá apps/api/src/app.module.ts en el repo').id).toBe('developer');
    expect(registry.resolve('auto', '¿Cómo están los contenedores Docker y el backup?').id).toBe('homelab');
    expect(registry.resolve('auto', 'Buscame una película en Jellyfin').id).toBe('media');
    expect(registry.resolve('auto', 'Quiero que cancelen las descargas de esos capítulos').id).toBe('media');
    expect(registry.resolve('auto', 'Poneme algo de Soda Stereo en Spotify').id).toBe('media');
    expect(registry.resolve('auto', 'Poné https://open.spotify.com/track/123').id).toBe('media');
    expect(registry.resolve('auto', 'Revisá mi calendario de mañana').id).toBe('productivity');
    expect(
      registry.resolve(
        'auto',
        'Quiero que revisen los recordatorios que fueron completados y me indique si podés eliminar el de comprar leche',
      ).id,
    ).toBe('memory');
    expect(registry.resolve('auto', 'Revisá mis páginas en Notion').id).toBe('workspace');
    expect(
      registry.resolve(
        'auto',
        'https://app.notion.com/p/Jarvis-4445cca88dc180b08e00f7c2340ca608?showMoveTo=true Esta es tu página de notion',
      ).id,
    ).toBe('workspace');
    expect(registry.resolve('auto', 'Buscá mi presupuesto en Google Drive').id).toBe('workspace');
    expect(registry.resolve('auto', 'Es un archivo suelto en mi unidad').id).toBe('workspace');
    expect(registry.resolve('auto', 'Listame los issues abiertos en GitHub').id).toBe('developer');
    expect(registry.resolve('auto', '¿Cuáles son los repositorios que tengo piñados en Github?').id).toBe('developer');
    expect(
      registry.resolve('auto', 'Revisá https://github.com/MiguelMiguez/jarvis-homelab/pull/12').id,
    ).toBe('developer');
    expect(registry.resolve('auto', 'Prendé la luz del living').id).toBe('home');
    // Voice commands for TV/home must route strictly to home (including media.play_on_tv) even after memory turns
    const tvAgent = registry.resolve('auto', 'prendeme la tele', ['creame un recordatorio para mañana']);
    expect(tvAgent.id).toBe('home');
    expect(tvAgent.allowedToolPrefixes).toEqual(
      expect.arrayContaining([
        'home.list_entities',
        'home.get_state',
        'home.call_service',
        'home.run_script',
        'media.play_on_tv',
      ]),
    );
    expect(tvAgent.allowedToolPrefixes).not.toContain('home.');
    expect(tvAgent.allowedToolPrefixes).not.toContain('home.calendar_events');
    // "pendientes" in reminder queries (including Whisper typo "recordadorios") must not drag productivity tools
    expect(
      registry.resolve('auto', 'dictame todos los recordadorios que tengo pendientes').id,
    ).toBe('memory');
    // Generic "Ahora" must not bleed an unrelated previous specialist into a new task
    expect(
      registry.resolve('auto', 'Ahora prendeme la luz del cuarto', ['creame un proyecto nuevo']).id,
    ).toBe('home');
    // Generic greeting gets lean core toolset (not all 75+ tools), while explicit orchestrator keeps ['*']
    const greeting = registry.resolve('auto', 'Hola, ¿todo bien?');
    expect(greeting.id).toBe('orchestrator');
    expect(greeting.allowedToolPrefixes).toEqual(ORCHESTRATOR_AUTO_TOOL_PREFIXES);
    expect(registry.resolve('orchestrator', 'Hola').allowedToolPrefixes).toEqual(['*']);
    // Multi-domain chained requests compose only the matched specialists with maxSteps=10
    const chainedDockerMedia = registry.resolve('auto', 'Revisá Docker y buscame una película');
    expect(chainedDockerMedia.id).toBe('orchestrator');
    expect(chainedDockerMedia.maxSteps).toBe(10);
    expect(chainedDockerMedia.allowedToolPrefixes).toContain('homelab.');
    expect(chainedDockerMedia.allowedToolPrefixes).toContain('media.');
    expect(chainedDockerMedia.allowedToolPrefixes).not.toContain('*');
    expect(chainedDockerMedia.allowedToolPrefixes).not.toContain('notion.');

    const chainedNotionNews = registry.resolve(
      'auto',
      'conectate al notion y generame un resumen de lo que paso en argentina la semana pasada',
    );
    expect(chainedNotionNews.id).toBe('orchestrator');
    expect(chainedNotionNews.maxSteps).toBe(10);
    expect(chainedNotionNews.allowedToolPrefixes).toContain('notion.');
    expect(chainedNotionNews.allowedToolPrefixes).toContain('web.');
    expect(chainedNotionNews.allowedToolPrefixes).not.toContain('host.');

    const chainedMemoryNotion = registry.resolve(
      'auto',
      'Recordá que esta página con id Jarvis-4445cca88dc180b08e00f7c2340ca608 es tu punto de entrada a Notion, cambiá el titulo',
    );
    expect(chainedMemoryNotion.allowedToolPrefixes).toContain('memory.');
    expect(chainedMemoryNotion.allowedToolPrefixes).toContain('notion.');
    expect(chainedMemoryNotion.allowedToolPrefixes).not.toContain('*');

    // Follow-up continuity inherits the most recent matching user turn
    expect(
      registry.resolve('auto', 'Primero quiero que crees una nueva página dentro de ella', [
        'https://app.notion.com/p/Jarvis-4445cca88dc180b08e00f7c2340ca608',
      ]).id,
    ).toBe('workspace');

    // News summary + Notion works both standalone (workspace bridges web.*) and with prior turn
    const yesterdaySummaryNotion = registry.resolve(
      'auto',
      'Ahora generame un resumen del día de ayer y cargalo al notion en una nueva página',
    );
    expect(yesterdaySummaryNotion.allowedToolPrefixes).toContain('notion.');
    expect(yesterdaySummaryNotion.allowedToolPrefixes).toContain('web.search');
    expect(yesterdaySummaryNotion.maxSteps).toBe(10);

    const continuationMerged = registry.resolve(
      'auto',
      'Cargalo en Notion',
      ['Buscame las últimas noticias políticas de Argentina'],
    );
    expect(continuationMerged.id).toBe('orchestrator');
    expect(continuationMerged.allowedToolPrefixes).toContain('notion.');
    expect(continuationMerged.allowedToolPrefixes).toContain('web.');
    expect(continuationMerged.maxSteps).toBe(10);

    // Scheduled multi-domain automation includes automation.*, notion.*, web.*, notify.send
    const scheduledNews = registry.resolve(
      'auto',
      'Quiero una nueva automatización que todos los días a las 06:00 am me hagas un resumen de las noticias más importantes a nivel político y económico de la Argentina y del mundo del día anterior. Ese resumen lo debes cargar en notion en una nueva página y enviarme una notificación a las 8:30am.',
    );
    expect(scheduledNews.allowedToolPrefixes).toContain('automation.');
    expect(scheduledNews.allowedToolPrefixes).toContain('notion.');
    expect(scheduledNews.allowedToolPrefixes).toContain('web.');
    expect(scheduledNews.allowedToolPrefixes).toContain('notify.send');
    expect(scheduledNews.maxSteps).toBe(10);
  });

  it('filters tools according to least-privilege prefixes', () => {
    const allTools = [
      { id: 'git.list_repos' },
      { id: 'git.read_file' },
      { id: 'github.list_issues' },
      { id: 'web.search' },
      { id: 'web.fetch_page' },
      { id: 'homelab.status' },
      { id: 'host.restart_service' },
      { id: 'knowledge.search' },
      { id: 'knowledge.save_note' },
      { id: 'reminder.delete' },
      { id: 'memory.recall' },
      { id: 'notion.search' },
      { id: 'drive.search' },
      { id: 'spotify.control' },
      { id: 'home.calendar_events' },
      { id: 'home.call_service' },
    ];
    expect(registry.filterTools(registry.get('developer'), allTools).map((t) => t.id)).toEqual([
      'git.list_repos',
      'git.read_file',
      'github.list_issues',
      'web.search',
      'web.fetch_page',
      'knowledge.search',
      'knowledge.save_note',
      'memory.recall',
    ]);
    expect(registry.filterTools(registry.get('research'), allTools).map((t) => t.id)).toEqual([
      'web.search',
      'web.fetch_page',
      'knowledge.search',
      'knowledge.save_note',
      'memory.recall',
    ]);
    expect(registry.filterTools(registry.get('memory'), allTools).map((t) => t.id)).toEqual([
      'knowledge.search',
      'knowledge.save_note',
      'reminder.delete',
      'memory.recall',
    ]);
    expect(registry.filterTools(registry.get('workspace'), allTools).map((t) => t.id)).toEqual([
      'web.search',
      'web.fetch_page',
      'knowledge.search',
      'knowledge.save_note',
      'memory.recall',
      'notion.search',
      'drive.search',
    ]);
    expect(registry.filterTools(registry.get('productivity'), allTools).map((t) => t.id)).toEqual([
      'knowledge.search',
      'reminder.delete',
      'memory.recall',
      'home.calendar_events',
    ]);
    expect(registry.filterTools(registry.get('media'), allTools).map((t) => t.id)).toEqual(['spotify.control']);
    expect(registry.filterTools(registry.get('home'), allTools).map((t) => t.id)).toEqual(['home.call_service']);
    expect(registry.filterTools(registry.get('orchestrator'), allTools)).toHaveLength(allTools.length);

    // New routing keywords
    expect(registry.resolve('auto', 'Mostrame las estadísticas de AdGuard y DNS').id).toBe('homelab');
    expect(registry.resolve('auto', 'Revisá los logs y la latencia de endpoints').id).toBe('homelab');
    expect(registry.resolve('auto', 'Abrí el tablero kanban de mis tareas').id).toBe('productivity');
  });

  it('returns explainable routing traces for explicit, auto, continuation and fallback modes', () => {
    const explicit = registry.resolveWithTrace('homelab', 'hola');
    expect(explicit.trace.mode).toBe('explicit');
    expect(explicit.trace.selectedAgentId).toBe('homelab');
    expect(explicit.trace.reason).toContain('Infraestructura');

    const auto = registry.resolveWithTrace('auto', 'Creá el proyecto ACA');
    expect(auto.trace.mode).toBe('auto');
    expect(auto.trace.selectedAgentId).toBe('productivity');
    expect(auto.trace.candidates[0]?.matchedKeywords).toContain('proyecto');

    const composed = registry.resolveWithTrace('auto', 'Revisá Docker y creá una nota');
    expect(composed.trace.composedAgents?.length).toBeGreaterThanOrEqual(2);
    expect(composed.trace.reason).toContain('Se combinaron');

    const continuation = registry.resolveWithTrace('auto', 'Y cambiá el título', [
      'Revisá mi página en Notion',
    ]);
    expect(continuation.trace.mode).toBe('continuation');
    expect(continuation.trace.selectedAgentId).toBe('workspace');

    const fallback = registry.resolveWithTrace('auto', 'Hola buenas tardes');
    expect(fallback.trace.mode).toBe('fallback');
    expect(fallback.trace.selectedAgentId).toBe('orchestrator');
    expect(isFallbackOrchestrator(fallback.profile)).toBe(true);
    expect(isFallbackOrchestrator(composed.profile)).toBe(false);
    expect(isFallbackOrchestrator(registry.get('orchestrator'))).toBe(false);
  });

  it('wires tools.discover and missing specialist cross-domain tools cleanly without breaking reminder routing', () => {
    const sampleTools = [
      { id: 'tools.discover' },
      { id: 'gaming.status' },
      { id: 'knowledge.list' },
      { id: 'knowledge.read' },
      { id: 'knowledge.navigate' },
      { id: 'knowledge.save_note' },
      { id: 'home.list_entities' },
    ];

    for (const agent of registry.list()) {
      expect(registry.filterTools(agent, sampleTools).map((t) => t.id)).toContain('tools.discover');
    }
    expect(registry.filterTools(registry.get('homelab'), sampleTools).map((t) => t.id)).toContain('gaming.status');
    expect(registry.filterTools(registry.get('media'), sampleTools).map((t) => t.id)).toContain('home.list_entities');
    for (const id of ['developer', 'workspace', 'productivity'] as const) {
      const ids = registry.filterTools(registry.get(id), sampleTools).map((t) => t.id);
      expect(ids).toEqual(expect.arrayContaining(['knowledge.list', 'knowledge.read']));
    }
    expect(registry.filterTools(registry.get('research'), sampleTools).map((t) => t.id)).toEqual(
      expect.arrayContaining(['knowledge.navigate', 'knowledge.save_note']),
    );

    expect(registry.resolve('auto', 'poneme en pendientes comprar cafe').id).toBe('productivity');
    expect(registry.resolve('auto', 'agregame un to-do para llamar al medico').id).toBe('productivity');
    expect(registry.resolve('auto', 'crea un pendiente: llamar al contador').id).toBe('productivity');
    const pendingBackup = registry.resolve('auto', 'crea un pendiente: revisar backups');
    expect(pendingBackup.allowedToolPrefixes).toEqual(expect.arrayContaining(['productivity.', 'homelab.']));
    // Reminder queries with "pendientes" still stay strictly on memory.
    expect(registry.resolve('auto', 'dictame todos los recordadorios que tengo pendientes').id).toBe('memory');
  });
});
