import { describe, expect, it } from 'vitest';
import { buildAdjacency, buildSimNodes, findNodeAt, screenToWorld, stepSimulation } from './graphLayout';

describe('graphLayout', () => {
  const sampleNodes = [
    { id: 'root:user', entityId: 'u1', kind: 'hub' as const, label: 'JARVIS', group: 'hub', weight: 5 },
    { id: 'hub:notes', entityId: 'hub:notes', kind: 'hub' as const, label: 'Notas', group: 'note', weight: 3.5 },
    { id: 'note:1', entityId: 'n1', kind: 'note' as const, label: 'Arquitectura', group: 'note', weight: 1.5 },
  ];
  const sampleEdges = [
    { source: 'root:user', target: 'hub:notes', relation: 'domain' },
    { source: 'hub:notes', target: 'note:1', relation: 'contains' },
  ];

  it('places root at origin, builds adjacency map and settles positions', () => {
    const sim = buildSimNodes(sampleNodes);
    expect(sim[0]?.x).toBe(0);
    expect(sim[0]?.y).toBe(0);

    const adj = buildAdjacency(sampleEdges);
    expect(adj.get('hub:notes')?.has('root:user')).toBe(true);
    expect(adj.get('hub:notes')?.has('note:1')).toBe(true);

    const energy = stepSimulation(sim, sampleEdges, 0.8);
    expect(energy).toBeGreaterThan(0);
    expect(Number.isFinite(sim[2]!.x)).toBe(true);
  });

  it('converts screen coordinates to world coordinates and hit-tests nodes', () => {
    const sim = buildSimNodes(sampleNodes);
    const world = screenToWorld(400, 300, 800, 600, { offsetX: 0, offsetY: 0, scale: 1 });
    expect(world).toEqual({ x: 0, y: 0 });
    expect(findNodeAt(sim, 0, 0)?.id).toBe('root:user');
    expect(findNodeAt(sim, 9999, 9999)).toBeNull();
  });
});
