import { describe, expect, it } from 'vitest';
import {
  buildAdjacency,
  buildSimNodes,
  createDefaultCamera3D,
  findProjectedNodeAt,
  projectNodes3D,
  projectPoint3D,
  stepSimulation,
  unprojectDeltaToWorld3D,
  warmUpSimulation,
} from './graphLayout';

describe('graphLayout (3D)', () => {
  const sampleNodes = [
    { id: 'root:user', entityId: 'u1', kind: 'hub' as const, label: 'JARVIS', group: 'hub', weight: 5 },
    { id: 'hub:notes', entityId: 'hub:notes', kind: 'hub' as const, label: 'Notas', group: 'note', weight: 3.5 },
    { id: 'note:1', entityId: 'n1', kind: 'note' as const, label: 'Arquitectura', group: 'note', weight: 1.5 },
    { id: 'note:2', entityId: 'n2', kind: 'note' as const, label: 'Domótica', group: 'note', weight: 1.2 },
    { id: 'note:3', entityId: 'n3', kind: 'note' as const, label: 'Backups', group: 'note', weight: 1.0 },
  ];
  const sampleEdges = [
    { source: 'root:user', target: 'hub:notes', relation: 'domain' },
    { source: 'hub:notes', target: 'note:1', relation: 'contains' },
    { source: 'hub:notes', target: 'note:2', relation: 'contains' },
    { source: 'hub:notes', target: 'note:3', relation: 'contains' },
  ];

  it('places root at origin, spreads nodes in 3D, builds adjacency and steps simulation', () => {
    const sim = buildSimNodes(sampleNodes);
    expect(sim[0]?.x).toBe(0);
    expect(sim[0]?.y).toBe(0);
    expect(sim[0]?.z).toBe(0);

    const hasZSpread = sim.some((n) => Math.abs(n.z) > 1);
    expect(hasZSpread).toBe(true);

    const adj = buildAdjacency(sampleEdges);
    expect(adj.get('hub:notes')?.has('root:user')).toBe(true);
    expect(adj.get('hub:notes')?.has('note:1')).toBe(true);

    const energy = stepSimulation(sim, sampleEdges, 0.8);
    expect(energy).toBeGreaterThan(0);
    expect(Number.isFinite(sim[2]!.z)).toBe(true);
  });

  it('separates overlapping nodes via hard-sphere collision resolution', () => {
    const sim = buildSimNodes(sampleNodes);
    // Stack all nodes at nearly the exact same 3D coordinate.
    for (const node of sim) {
      node.x = 1;
      node.y = 0;
      node.z = 0;
    }

    warmUpSimulation(sim, sampleEdges, 40);

    for (let i = 0; i < sim.length; i++) {
      for (let j = i + 1; j < sim.length; j++) {
        const a = sim[i]!;
        const b = sim[j]!;
        const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        expect(dist).toBeGreaterThan(a.radius + b.radius);
      }
    }
  });

  it('projects 3D points sorted far-to-near and picks the front-most node on hit-test', () => {
    const cam = { ...createDefaultCamera3D(), yaw: 0, pitch: 0, distance: 600, fov: 600 };
    const center = projectPoint3D(0, 0, 0, 800, 600, cam);
    expect(center.visible).toBe(true);
    expect(center.sx).toBeCloseTo(400);
    expect(center.sy).toBeCloseTo(300);

    const sim = buildSimNodes(sampleNodes.slice(0, 2));
    // Place hub:notes directly in front of root:user along the camera axis.
    sim[0]!.x = 0;
    sim[0]!.y = 0;
    sim[0]!.z = 0;
    sim[1]!.x = 0;
    sim[1]!.y = 0;
    sim[1]!.z = -120;

    const projected = projectNodes3D(sim, 800, 600, cam);
    expect(projected[0]?.node.id).toBe('root:user');
    expect(projected[1]?.node.id).toBe('hub:notes');
    expect(findProjectedNodeAt(projected, 400, 300)?.node.id).toBe('hub:notes');
    expect(findProjectedNodeAt(projected, 10, 10)).toBeNull();

    const delta = unprojectDeltaToWorld3D(100, 0, 600, cam);
    expect(delta.x).toBeCloseTo(100);
    expect(delta.y).toBeCloseTo(0);
    expect(delta.z).toBeCloseTo(0);
  });
});
