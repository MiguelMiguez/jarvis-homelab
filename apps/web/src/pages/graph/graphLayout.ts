import type { KnowledgeGraphEdge, KnowledgeGraphNode } from '../../interfaces';

export interface SimNode extends KnowledgeGraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  pinned?: boolean;
}

export interface GraphViewport {
  offsetX: number;
  offsetY: number;
  scale: number;
}

const DOMAIN_ORDER = ['project', 'task', 'note', 'memory', 'knowledge', 'reminder', 'automation', 'tag'] as const;

export function nodeRadius(node: Pick<KnowledgeGraphNode, 'id' | 'kind' | 'weight'>): number {
  if (node.kind === 'hub') return node.id === 'root:user' ? 18 : 12;
  if (node.kind === 'tag') return 5.5;
  return Math.max(6, Math.min(13, 4.5 + node.weight * 2.4));
}

/** Deterministic initial radial layout grouped by entity domain so clusters separate immediately. */
export function buildSimNodes(nodes: readonly KnowledgeGraphNode[]): SimNode[] {
  const byGroup = new Map<string, KnowledgeGraphNode[]>();
  for (const node of nodes) {
    const list = byGroup.get(node.group) ?? [];
    list.push(node);
    byGroup.set(node.group, list);
  }

  return nodes.map((node, globalIndex) => {
    if (node.id === 'root:user') {
      return { ...node, x: 0, y: 0, vx: 0, vy: 0, radius: nodeRadius(node) };
    }
    const domainIdx = Math.max(0, DOMAIN_ORDER.indexOf(node.group as (typeof DOMAIN_ORDER)[number]));
    const baseAngle = (domainIdx / DOMAIN_ORDER.length) * Math.PI * 2 - Math.PI / 2;
    const groupItems = byGroup.get(node.group) ?? [node];
    const localIdx = groupItems.indexOf(node);

    if (node.kind === 'hub') {
      const dist = 165;
      return {
        ...node,
        x: Math.cos(baseAngle) * dist,
        y: Math.sin(baseAngle) * dist,
        vx: 0,
        vy: 0,
        radius: nodeRadius(node),
      };
    }

    const spread = 0.62;
    const frac = groupItems.length > 1 ? localIdx / (groupItems.length - 1) - 0.5 : 0;
    const angle = baseAngle + frac * spread + ((globalIndex % 5) - 2) * 0.04;
    const dist = (node.kind === 'project' ? 235 : node.kind === 'tag' ? 355 : 290) + (localIdx % 4) * 28;
    return {
      ...node,
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      vx: 0,
      vy: 0,
      radius: nodeRadius(node),
    };
  });
}

/** Builds an undirected adjacency map for fast hover/selection highlighting. */
export function buildAdjacency(edges: readonly KnowledgeGraphEdge[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const edge of edges) {
    let from = map.get(edge.source);
    if (!from) {
      from = new Set<string>();
      map.set(edge.source, from);
    }
    from.add(edge.target);

    let to = map.get(edge.target);
    if (!to) {
      to = new Set<string>();
      map.set(edge.target, to);
    }
    to.add(edge.source);
  }
  return map;
}

/** Advances one lightweight force-directed simulation step (Coulomb repulsion + Hooke springs + centering). */
export function stepSimulation(
  nodes: SimNode[],
  edges: readonly KnowledgeGraphEdge[],
  alpha = 0.85,
): number {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const repulsion = 2600;
  const springK = 0.032;
  const centerK = 0.008;
  const damping = 0.82;

  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let distSq = dx * dx + dy * dy;
      if (distSq < 1) {
        dx = 0.7;
        dy = 0.7;
        distSq = 1;
      }
      if (distSq > 360_000) continue;
      const dist = Math.sqrt(distSq);
      const force = (repulsion * alpha) / distSq;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (!a.pinned) {
        a.vx -= fx;
        a.vy -= fy;
      }
      if (!b.pinned) {
        b.vx += fx;
        b.vy += fy;
      }
    }
  }

  for (const edge of edges) {
    const a = byId.get(edge.source);
    const b = byId.get(edge.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const targetLen = edge.relation === 'domain' ? 145 : edge.relation === 'contains' ? 92 : 76;
    const force = (dist - targetLen) * springK * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    if (!a.pinned) {
      a.vx += fx;
      a.vy += fy;
    }
    if (!b.pinned) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  let totalEnergy = 0;
  for (const node of nodes) {
    if (node.pinned) {
      node.vx = 0;
      node.vy = 0;
      continue;
    }
    node.vx = (node.vx - node.x * centerK * alpha) * damping;
    node.vy = (node.vy - node.y * centerK * alpha) * damping;
    const maxSpeed = 14;
    const speed = Math.hypot(node.vx, node.vy);
    if (speed > maxSpeed) {
      node.vx = (node.vx / speed) * maxSpeed;
      node.vy = (node.vy / speed) * maxSpeed;
    }
    node.x += node.vx;
    node.y += node.vy;
    totalEnergy += speed;
  }
  return totalEnergy;
}

export function screenToWorld(
  sx: number,
  sy: number,
  width: number,
  height: number,
  vp: GraphViewport,
): { x: number; y: number } {
  return {
    x: (sx - width / 2 - vp.offsetX) / vp.scale,
    y: (sy - height / 2 - vp.offsetY) / vp.scale,
  };
}

export function findNodeAt(nodes: readonly SimNode[], worldX: number, worldY: number): SimNode | null {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]!;
    const hitRadius = n.radius + 6;
    if (Math.hypot(worldX - n.x, worldY - n.y) <= hitRadius) {
      return n;
    }
  }
  return null;
}
