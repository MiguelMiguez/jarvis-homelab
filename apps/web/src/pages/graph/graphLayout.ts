import type { KnowledgeGraphEdge, KnowledgeGraphNode } from '../../interfaces';

export interface SimNode extends KnowledgeGraphNode {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  pinned?: boolean;
}

export interface GraphCamera3D {
  /** Horizontal rotation around Y axis (radians). */
  yaw: number;
  /** Vertical elevation around X axis (radians, clamped). */
  pitch: number;
  /** Distance from camera to target point in world units. */
  distance: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  /** Perspective focal length in pixels. */
  fov: number;
}

export interface ProjectedPoint3D {
  sx: number;
  sy: number;
  depth: number;
  scale: number;
  visible: boolean;
}

export interface ProjectedNode3D extends ProjectedPoint3D {
  node: SimNode;
  screenRadius: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const DOMAIN_ORDER = ['project', 'task', 'note', 'memory', 'knowledge', 'reminder', 'automation', 'tag'] as const;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MIN_DEPTH = 40;

export const CAMERA_MIN_PITCH = -1.35;
export const CAMERA_MAX_PITCH = 1.35;
export const CAMERA_MIN_DISTANCE = 240;
export const CAMERA_MAX_DISTANCE = 2200;

export function createDefaultCamera3D(): GraphCamera3D {
  return {
    yaw: 0.55,
    pitch: 0.28,
    distance: 980,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    fov: 760,
  };
}

export function nodeRadius(node: Pick<KnowledgeGraphNode, 'id' | 'kind' | 'weight'>): number {
  if (node.kind === 'hub') return node.id === 'root:user' ? 20 : 13;
  if (node.kind === 'tag') return 6;
  return Math.max(7, Math.min(13, 5 + node.weight * 2.2));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Unit direction on a Fibonacci sphere for even 3D distribution. */
function fibonacciDirection(index: number, count: number): Vec3 {
  if (count <= 1) return { x: 0, y: 0, z: 1 };
  const y = 1 - (index / (count - 1)) * 2;
  const ring = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = GOLDEN_ANGLE * index;
  return { x: Math.cos(theta) * ring, y, z: Math.sin(theta) * ring };
}

/** Two unit vectors orthogonal to `dir` to form a local tangent frame. */
function tangentBasis(dir: Vec3): { u: Vec3; v: Vec3 } {
  const ref: Vec3 = Math.abs(dir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const ux = ref.y * dir.z - ref.z * dir.y;
  const uy = ref.z * dir.x - ref.x * dir.z;
  const uz = ref.x * dir.y - ref.y * dir.x;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  const u: Vec3 = { x: ux / uLen, y: uy / uLen, z: uz / uLen };
  const v: Vec3 = {
    x: dir.y * u.z - dir.z * u.y,
    y: dir.z * u.x - dir.x * u.z,
    z: dir.x * u.y - dir.y * u.x,
  };
  return { u, v };
}

/**
 * Deterministic initial 3D layout on a Fibonacci sphere grouped by entity domain,
 * giving every cluster wide angular separation from frame 0.
 */
export function buildSimNodes(nodes: readonly KnowledgeGraphNode[]): SimNode[] {
  const byGroup = new Map<string, KnowledgeGraphNode[]>();
  for (const node of nodes) {
    const list = byGroup.get(node.group) ?? [];
    list.push(node);
    byGroup.set(node.group, list);
  }

  return nodes.map((node) => {
    if (node.id === 'root:user') {
      return { ...node, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, radius: nodeRadius(node) };
    }
    const domainIdx = Math.max(0, DOMAIN_ORDER.indexOf(node.group as (typeof DOMAIN_ORDER)[number]));
    const dir = fibonacciDirection(domainIdx, DOMAIN_ORDER.length);
    const groupItems = byGroup.get(node.group) ?? [node];
    const localIdx = groupItems.indexOf(node);

    if (node.kind === 'hub') {
      const dist = 240;
      return {
        ...node,
        x: dir.x * dist,
        y: dir.y * dist,
        z: dir.z * dist,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: nodeRadius(node),
      };
    }

    const { u, v } = tangentBasis(dir);
    const ringAngle = localIdx * GOLDEN_ANGLE;
    const spreadFrac = groupItems.length > 1 ? Math.sqrt((localIdx + 0.5) / groupItems.length) : 0;
    const coneSpread = 0.25 + spreadFrac * 0.65;
    const rawX = dir.x + (u.x * Math.cos(ringAngle) + v.x * Math.sin(ringAngle)) * coneSpread;
    const rawY = dir.y + (u.y * Math.cos(ringAngle) + v.y * Math.sin(ringAngle)) * coneSpread;
    const rawZ = dir.z + (u.z * Math.cos(ringAngle) + v.z * Math.sin(ringAngle)) * coneSpread;
    const len = Math.hypot(rawX, rawY, rawZ) || 1;
    const baseDist = node.kind === 'project' ? 370 : node.kind === 'tag' ? 540 : 420;
    const dist = baseDist + (localIdx % 4) * 42;

    return {
      ...node,
      x: (rawX / len) * dist,
      y: (rawY / len) * dist,
      z: (rawZ / len) * dist,
      vx: 0,
      vy: 0,
      vz: 0,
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

/**
 * Advances one lightweight 3D force-directed simulation step:
 * 3D Coulomb repulsion + Hooke springs + centering + hard-sphere anti-overlap pass.
 */
export function stepSimulation(
  nodes: SimNode[],
  edges: readonly KnowledgeGraphEdge[],
  alpha = 0.85,
): number {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const repulsion = 18_000;
  const springK = 0.036;
  const centerK = 0.0045;
  const damping = 0.8;

  // 1. 3D Coulomb repulsion
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dz = b.z - a.z;
      let distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < 1) {
        const angle = (i * 1.618 + j * 2.399) % (Math.PI * 2);
        dx = Math.cos(angle);
        dy = Math.sin(angle) * 0.5;
        dz = Math.sin(angle);
        distSq = dx * dx + dy * dy + dz * dz;
      }
      if (distSq > 1_600_000) continue;
      const dist = Math.sqrt(distSq);
      const force = (repulsion * alpha) / distSq;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      const fz = (dz / dist) * force;
      if (!a.pinned) {
        a.vx -= fx;
        a.vy -= fy;
        a.vz -= fz;
      }
      if (!b.pinned) {
        b.vx += fx;
        b.vy += fy;
        b.vz += fz;
      }
    }
  }

  // 2. 3D Hooke springs
  for (const edge of edges) {
    const a = byId.get(edge.source);
    const b = byId.get(edge.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const targetLen = edge.relation === 'domain' ? 240 : edge.relation === 'contains' ? 165 : 140;
    const force = (dist - targetLen) * springK * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    const fz = (dz / dist) * force;
    if (!a.pinned) {
      a.vx += fx;
      a.vy += fy;
      a.vz += fz;
    }
    if (!b.pinned) {
      b.vx -= fx;
      b.vy -= fy;
      b.vz -= fz;
    }
  }

  // 3. Integrate velocities
  let totalEnergy = 0;
  for (const node of nodes) {
    if (node.pinned) {
      node.vx = 0;
      node.vy = 0;
      node.vz = 0;
      continue;
    }
    const pull = node.id === 'root:user' ? centerK * 4 : centerK;
    node.vx = (node.vx - node.x * pull * alpha) * damping;
    node.vy = (node.vy - node.y * pull * alpha) * damping;
    node.vz = (node.vz - node.z * pull * alpha) * damping;

    const maxSpeed = 24;
    const speed = Math.hypot(node.vx, node.vy, node.vz);
    if (speed > maxSpeed) {
      const ratio = maxSpeed / speed;
      node.vx *= ratio;
      node.vy *= ratio;
      node.vz *= ratio;
    }
    node.x += node.vx;
    node.y += node.vy;
    node.z += node.vz;
    totalEnergy += speed;
  }

  // 4. Hard-sphere anti-overlap collision resolution
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dz = b.z - a.z;
      let dist = Math.hypot(dx, dy, dz);
      const minDist = (a.radius + b.radius) * 3.4 + 34;
      if (dist >= minDist) continue;
      if (dist < 0.001) {
        const angle = (i * 2.399 + j * 1.17) % (Math.PI * 2);
        dx = Math.cos(angle);
        dy = Math.sin(angle * 0.7) * 0.6;
        dz = Math.sin(angle);
        dist = Math.hypot(dx, dy, dz) || 1;
      }
      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;
      const overlap = minDist - dist;
      if (a.pinned && !b.pinned) {
        b.x += nx * overlap;
        b.y += ny * overlap;
        b.z += nz * overlap;
      } else if (!a.pinned && b.pinned) {
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        a.z -= nz * overlap;
      } else if (!a.pinned && !b.pinned) {
        const half = overlap * 0.5;
        a.x -= nx * half;
        a.y -= ny * half;
        a.z -= nz * half;
        b.x += nx * half;
        b.y += ny * half;
        b.z += nz * half;
      }
      totalEnergy += overlap * 0.1;
    }
  }

  return totalEnergy;
}

/** Synchronously runs initial steps so the 3D constellation opens already separated. */
export function warmUpSimulation(
  nodes: SimNode[],
  edges: readonly KnowledgeGraphEdge[],
  steps = 65,
): void {
  let alpha = 1;
  for (let i = 0; i < steps; i++) {
    stepSimulation(nodes, edges, alpha);
    alpha *= 0.965;
  }
}

/** Projects a 3D world point onto 2D canvas coordinates using yaw/pitch orbit camera. */
export function projectPoint3D(
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  camera: GraphCamera3D,
): ProjectedPoint3D {
  const rx = x - camera.targetX;
  const ry = y - camera.targetY;
  const rz = z - camera.targetZ;

  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  const x1 = rx * cosY - rz * sinY;
  const z1 = rx * sinY + rz * cosY;

  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);
  const y2 = ry * cosP - z1 * sinP;
  const z2 = ry * sinP + z1 * cosP;

  const depth = z2 + camera.distance;
  if (depth < MIN_DEPTH) {
    return { sx: 0, sy: 0, depth, scale: 0, visible: false };
  }

  const scale = camera.fov / depth;
  return {
    sx: width / 2 + x1 * scale,
    sy: height / 2 + y2 * scale,
    depth,
    scale,
    visible: true,
  };
}

/** Projects nodes and sorts them far-to-near (Painter's algorithm). */
export function projectNodes3D(
  nodes: readonly SimNode[],
  width: number,
  height: number,
  camera: GraphCamera3D,
): ProjectedNode3D[] {
  const projected: ProjectedNode3D[] = [];
  for (const node of nodes) {
    const p = projectPoint3D(node.x, node.y, node.z, width, height, camera);
    if (!p.visible) continue;
    projected.push({
      node,
      sx: p.sx,
      sy: p.sy,
      depth: p.depth,
      scale: p.scale,
      screenRadius: Math.max(3, node.radius * p.scale),
      visible: true,
    });
  }
  projected.sort((a, b) => b.depth - a.depth);
  return projected;
}

/** Hit-tests projected nodes near-to-far so the visually front-most sphere wins. */
export function findProjectedNodeAt(
  projectedNodes: readonly ProjectedNode3D[],
  sx: number,
  sy: number,
): ProjectedNode3D | null {
  for (let i = projectedNodes.length - 1; i >= 0; i--) {
    const p = projectedNodes[i]!;
    const hitRadius = Math.max(12, p.screenRadius + 6);
    if (Math.hypot(sx - p.sx, sy - p.sy) <= hitRadius) {
      return p;
    }
  }
  return null;
}

/** Maps a 2D screen-space drag delta to a 3D world-space delta parallel to the camera plane. */
export function unprojectDeltaToWorld3D(
  dxScreen: number,
  dyScreen: number,
  depth: number,
  camera: GraphCamera3D,
): Vec3 {
  const invScale = depth / camera.fov;
  const vx = dxScreen * invScale;
  const vy = dyScreen * invScale;

  // Inverse pitch around X
  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);
  const y1 = vy * cosP;
  const z1 = -vy * sinP;

  // Inverse yaw around Y
  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  return {
    x: vx * cosY + z1 * sinY,
    y: y1,
    z: -vx * sinY + z1 * cosY,
  };
}

/** Smoothly interpolates camera toward a goal state. Returns true if still moving. */
export function lerpCamera3D(current: GraphCamera3D, goal: GraphCamera3D, factor = 0.14): boolean {
  const nextYaw = current.yaw + (goal.yaw - current.yaw) * factor;
  const nextPitch = current.pitch + (goal.pitch - current.pitch) * factor;
  const nextDist = current.distance + (goal.distance - current.distance) * factor;
  const nextX = current.targetX + (goal.targetX - current.targetX) * factor;
  const nextY = current.targetY + (goal.targetY - current.targetY) * factor;
  const nextZ = current.targetZ + (goal.targetZ - current.targetZ) * factor;

  const moving =
    Math.abs(goal.yaw - nextYaw) > 0.0008 ||
    Math.abs(goal.pitch - nextPitch) > 0.0008 ||
    Math.abs(goal.distance - nextDist) > 0.5 ||
    Math.abs(goal.targetX - nextX) > 0.4 ||
    Math.abs(goal.targetY - nextY) > 0.4 ||
    Math.abs(goal.targetZ - nextZ) > 0.4;

  current.yaw = nextYaw;
  current.pitch = clamp(nextPitch, CAMERA_MIN_PITCH, CAMERA_MAX_PITCH);
  current.distance = clamp(nextDist, CAMERA_MIN_DISTANCE, CAMERA_MAX_DISTANCE);
  current.targetX = nextX;
  current.targetY = nextY;
  current.targetZ = nextZ;

  return moving;
}
