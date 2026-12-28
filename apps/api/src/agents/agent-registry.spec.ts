import { AGENT_PROFILES, AgentRegistry, assertValidAgents } from './agent-registry.js';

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
    expect(registry.resolve('auto', 'Revisá mi calendario de mañana').id).toBe('productivity');
    expect(registry.resolve('auto', 'Revisá mis páginas en Notion').id).toBe('productivity');
    expect(registry.resolve('auto', 'Buscá mi presupuesto en Google Drive').id).toBe('productivity');
    expect(registry.resolve('auto', 'Listame los issues abiertos en GitHub').id).toBe('developer');
    expect(registry.resolve('auto', 'Prendé la luz del living').id).toBe('home');
    // Ambiguous multi-domain or generic falls back to orchestrator
    expect(registry.resolve('auto', 'Hola, ¿todo bien?').id).toBe('orchestrator');
    expect(registry.resolve('auto', 'Revisá Docker y buscame una película').id).toBe('orchestrator');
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
    ]);
    expect(registry.filterTools(registry.get('research'), allTools).map((t) => t.id)).toEqual([
      'web.search',
      'web.fetch_page',
      'knowledge.search',
    ]);
    expect(registry.filterTools(registry.get('productivity'), allTools).map((t) => t.id)).toEqual([
      'knowledge.search',
      'knowledge.save_note',
      'notion.search',
      'drive.search',
      'home.calendar_events',
    ]);
    expect(registry.filterTools(registry.get('media'), allTools).map((t) => t.id)).toEqual(['spotify.control']);
    expect(registry.filterTools(registry.get('orchestrator'), allTools)).toHaveLength(allTools.length);
  });
});
