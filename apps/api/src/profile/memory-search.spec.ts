import {
  chunkDocument,
  findPotentialConflictIds,
  fuseReciprocalRank,
  lexicalOverlapScore,
  tokenizeForMatch,
} from './memory-search.js';

describe('memory-search', () => {
  it('tokenizes accents, removes stopwords and keeps technical tokens', () => {
    expect(tokenizeForMatch('Decisión sobre pgvector y Caddy en el homelab!')).toEqual([
      'decision',
      'pgvector',
      'caddy',
      'homelab',
    ]);
  });

  it('scores lexical overlap including project name', () => {
    expect(lexicalOverlapScore('pgvector postgres', 'Elegimos extensión vectorial', 'pgvector-db')).toBeGreaterThan(0);
    expect(lexicalOverlapScore('caddy', 'Elegimos pgvector', 'jarvis')).toBe(0);
  });

  it('fuses lexical and semantic rankings with RRF and kind weights', () => {
    const a = { id: 'a', kind: 'fact' };
    const b = { id: 'b', kind: 'hypothesis' };
    const c = { id: 'c', kind: 'decision' };

    const fused = fuseReciprocalRank([a, b], [c, a], {
      kindWeight: (item) => (item.kind === 'hypothesis' ? 0.9 : 1.1),
    });

    expect(fused[0]?.item.id).toBe('a');
    expect(fused[0]?.matchType).toBe('hybrid');
    expect(fused.find((r) => r.item.id === 'c')?.matchType).toBe('semantic');
    expect(fused.find((r) => r.item.id === 'b')?.matchType).toBe('lexical');
    expect(fused.find((r) => r.item.id === 'c')!.score).toBeGreaterThan(
      fused.find((r) => r.item.id === 'b')!.score,
    );
  });

  it('chunks long documents respecting max size and overlap', () => {
    expect(chunkDocument('   ')).toEqual([]);
    expect(chunkDocument('nota corta')).toEqual(['nota corta']);

    const p1 = 'Primer párrafo técnico sobre Caddy y Tailscale. '.repeat(12).trim();
    const p2 = 'Segundo párrafo técnico sobre pgvector y backups restic. '.repeat(12).trim();
    const chunks = chunkDocument(`${p1}\n\n${p2}`, 400, 80);

    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.length <= 420)).toBe(true);
    expect(chunks.join(' ')).toContain('Caddy');
    expect(chunks.join(' ')).toContain('pgvector');
  });

  it('detects potential conflicts only in the same category or project', () => {
    const existing = [
      { id: '1', category: 'decision', project: 'jarvis', content: 'Usar pgvector sobre PostgreSQL 17' },
      { id: '2', category: 'fact', project: 'otro', content: 'Usar pgvector sobre PostgreSQL 17' },
      { id: '3', category: 'decision', project: 'jarvis', content: 'Configurar backups diarios con restic' },
    ];

    expect(
      findPotentialConflictIds(
        { category: 'decision', project: 'jarvis', content: 'Elegir pgvector sobre PostgreSQL 17' },
        existing,
      ),
    ).toEqual(['1']);
  });
});
