import { KanbanSquare, LocateFixed, Minus, Orbit, Pause, Plus, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type WheelEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { IconButton } from '../../components/IconButton';
import { Input } from '../../components/Input';
import { Loader } from '../../components/Loader';
import { PageHeader } from '../../components/PageHeader';
import { StatusBadge } from '../../components/StatusBadge';
import { useKnowledgeGraph } from '../../hooks/graph/useKnowledgeGraph';
import { useTheme } from '../../hooks/useTheme';
import type { GraphNodeKind } from '../../interfaces';
import { readCssVar, readCssVars } from '../../utils/cssTokens';
import { buildKanbanLinkFromGraphNode } from '../kanban/kanbanMappers';
import {
  buildAdjacency,
  buildSimNodes,
  CAMERA_MAX_DISTANCE,
  CAMERA_MAX_PITCH,
  CAMERA_MIN_DISTANCE,
  CAMERA_MIN_PITCH,
  createDefaultCamera3D,
  findProjectedNodeAt,
  lerpCamera3D,
  projectNodes3D,
  stepSimulation,
  unprojectDeltaToWorld3D,
  warmUpSimulation,
  type GraphCamera3D,
  type ProjectedNode3D,
  type SimNode,
} from './graphLayout';
import './GraphPage.css';

const KIND_LABELS: Record<GraphNodeKind, string> = {
  hub: 'Núcleos',
  project: 'Proyectos',
  task: 'Tareas',
  note: 'Notas',
  memory: 'Recuerdos',
  knowledge: 'RAG',
  reminder: 'Recordatorios',
  automation: 'Automatizaciones',
  tag: 'Etiquetas',
};

const ALL_KINDS = Object.keys(KIND_LABELS) as GraphNodeKind[];

interface LabelBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);
}

function readGraphPalette() {
  const vars = readCssVars({
    hub: '--color-graph-hub',
    project: '--color-graph-project',
    task: '--color-graph-task',
    note: '--color-graph-note',
    memory: '--color-graph-memory',
    knowledge: '--color-graph-knowledge',
    reminder: '--color-graph-reminder',
    automation: '--color-graph-automation',
    tag: '--color-graph-tag',
    edge: '--color-graph-edge',
    edgeActive: '--color-graph-edge-active',
    textPrimary: '--color-text-primary',
    textSecondary: '--color-text-secondary',
    accent: '--color-accent',
    canvasBg: '--color-graph-canvas-bg',
    canvasCenter: '--color-graph-canvas-center',
  });
  const fontSans = readCssVar('--font-family-sans', 'system-ui, sans-serif');
  return {
    kinds: {
      hub: vars.hub || '#ff9f0a',
      project: vars.project || '#bf5af2',
      task: vars.task || '#0a84ff',
      note: vars.note || '#30d158',
      memory: vars.memory || '#ff6b35',
      knowledge: vars.knowledge || '#64d2ff',
      reminder: vars.reminder || '#ff375f',
      automation: vars.automation || '#ffd60a',
      tag: vars.tag || '#8e8e93',
    } satisfies Record<GraphNodeKind, string>,
    edge: vars.edge || 'rgba(255, 255, 255, 0.14)',
    edgeActive: vars.edgeActive || 'rgba(10, 132, 255, 0.65)',
    textPrimary: vars.textPrimary || '#f5f5f7',
    textSecondary: vars.textSecondary || '#a1a1a6',
    accent: vars.accent || '#0a84ff',
    canvasBg: vars.canvasBg || '#08080a',
    canvasCenter: vars.canvasCenter || '#141418',
    fontSans,
  };
}

/**
 * Interactive 3D Knowledge Graph rendered entirely on the client PC via Canvas 2D perspective
 * projection (zero external 3D dependencies, zero extra homelab load, strict CSP compatible).
 */
export const GraphPage = () => {
  const { graph, loading, error, reload } = useKnowledgeGraph();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const focusParam = searchParams.get('focus');
  const handledFocusRef = useRef<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const projectedRef = useRef<ProjectedNode3D[]>([]);
  const cameraRef = useRef<GraphCamera3D>(createDefaultCamera3D());
  const goalCameraRef = useRef<GraphCamera3D>(createDefaultCamera3D());
  const cameraAnimatingRef = useRef(false);
  const alphaRef = useRef(0);
  const autoOrbitRef = useRef(false);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const scheduleFrameRef = useRef<() => void>(() => undefined);

  const dragStateRef = useRef<{
    mode: 'none' | 'orbit' | 'pan' | 'node';
    node: SimNode | null;
    nodeDepth: number;
    moved: boolean;
    lastX: number;
    lastY: number;
  }>({ mode: 'none', node: null, nodeDepth: 900, moved: false, lastX: 0, lastY: 0 });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [hiddenKinds, setHiddenKinds] = useState<Set<GraphNodeKind>>(() => new Set());
  const [autoOrbit, setAutoOrbit] = useState(false);

  const adjacency = useMemo(() => buildAdjacency(graph?.edges ?? []), [graph]);
  const nodeMap = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const normalizedQuery = search.trim().toLowerCase();

  useEffect(() => {
    selectedIdRef.current = selectedId;
    scheduleFrameRef.current();
  }, [selectedId]);

  useEffect(() => {
    autoOrbitRef.current = autoOrbit;
    if (autoOrbit) scheduleFrameRef.current();
  }, [autoOrbit]);

  // Build and synchronously warm up the 3D sphere layout when new graph data arrives.
  useEffect(() => {
    if (!graph) return;
    const nodes = buildSimNodes(graph.nodes);
    warmUpSimulation(nodes, graph.edges, 65);
    simNodesRef.current = nodes;
    alphaRef.current = 0.25;
    scheduleFrameRef.current();
  }, [graph]);

  const focusNodeIn3D = useCallback((nodeId: string) => {
    const simNode = simNodesRef.current.find((n) => n.id === nodeId);
    if (!simNode) return;
    const current = cameraRef.current;
    goalCameraRef.current = {
      ...current,
      targetX: simNode.x,
      targetY: simNode.y,
      targetZ: simNode.z,
      distance: Math.min(current.distance, 680),
    };
    cameraAnimatingRef.current = true;
    scheduleFrameRef.current();
  }, []);

  const selectAndFocus = useCallback(
    (nodeId: string) => {
      setSelectedId(nodeId);
      focusNodeIn3D(nodeId);
    },
    [focusNodeIn3D],
  );

  // Focus node requested via `/graph?focus=<nodeId>` (e.g. jumping back from `/kanban`).
  useEffect(() => {
    if (!graph || !focusParam || handledFocusRef.current === focusParam) return;
    if (!nodeMap.has(focusParam)) return;
    handledFocusRef.current = focusParam;
    Promise.resolve().then(() => selectAndFocus(focusParam));
  }, [graph, focusParam, nodeMap, selectAndFocus]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !graph) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = readGraphPalette();
    let rafId = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = parent.clientWidth;
      const height = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      scheduleFrame();
    };

    const draw = () => {
      rafId = 0;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width <= 0 || height <= 0) return;

      const nodes = simNodesRef.current;
      const edges = graph.edges;
      const cam = cameraRef.current;
      let needsNext = false;

      if (alphaRef.current > 0.015) {
        stepSimulation(nodes, edges, alphaRef.current);
        alphaRef.current *= 0.96;
        needsNext = true;
      }

      if (cameraAnimatingRef.current) {
        const stillMoving = lerpCamera3D(cam, goalCameraRef.current, 0.14);
        cameraAnimatingRef.current = stillMoving;
        if (stillMoving) needsNext = true;
      } else if (autoOrbitRef.current && dragStateRef.current.mode === 'none') {
        cam.yaw += 0.0028;
        goalCameraRef.current.yaw = cam.yaw;
        needsNext = true;
      }

      const visibleNodes = nodes.filter((n) => !hiddenKinds.has(n.kind));
      const visibleIds = new Set(visibleNodes.map((n) => n.id));
      const projected = projectNodes3D(visibleNodes, width, height, cam);
      projectedRef.current = projected;
      const projectedById = new Map(projected.map((p) => [p.node.id, p]));

      const focusId = hoveredIdRef.current ?? selectedIdRef.current;
      const focusNeighbors = focusId ? (adjacency.get(focusId) ?? new Set<string>()) : null;
      const matchesQuery = (n: SimNode) =>
        !normalizedQuery ||
        n.label.toLowerCase().includes(normalizedQuery) ||
        (n.snippet?.toLowerCase().includes(normalizedQuery) ?? false) ||
        (n.tags?.some((t) => t.toLowerCase().includes(normalizedQuery)) ?? false);

      // Clear background with subtle radial depth gradient
      const bg = ctx.createRadialGradient(
        width * 0.5,
        height * 0.45,
        10,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72,
      );
      bg.addColorStop(0, palette.canvasCenter);
      bg.addColorStop(1, palette.canvasBg);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      const minDepth = projected.length > 0 ? projected[projected.length - 1]!.depth : 200;
      const maxDepth = projected.length > 0 ? projected[0]!.depth : 1400;
      const depthSpan = Math.max(200, maxDepth - minDepth);
      const depthFactor = (depth: number) => 1 - Math.max(0, Math.min(1, (depth - minDepth) / depthSpan));

      // 1. Edges (depth-faded)
      ctx.lineCap = 'round';
      for (const edge of edges) {
        if (!visibleIds.has(edge.source) || !visibleIds.has(edge.target)) continue;
        const a = projectedById.get(edge.source);
        const b = projectedById.get(edge.target);
        if (!a || !b) continue;
        const active = !focusId || edge.source === focusId || edge.target === focusId;
        const avgDf = (depthFactor(a.depth) + depthFactor(b.depth)) * 0.5;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.globalAlpha = active && focusId ? 0.9 : active ? 0.25 + avgDf * 0.55 : 0.06;
        ctx.strokeStyle = active && focusId ? palette.edgeActive : palette.edge;
        ctx.lineWidth = active && focusId ? 1.8 : 0.7 + avgDf * 0.7;
        ctx.stroke();
      }

      // 2. 3D Shaded Spheres (far-to-near)
      for (const p of projected) {
        const n = p.node;
        const color = palette.kinds[n.kind];
        const inFocus = !focusId || n.id === focusId || Boolean(focusNeighbors?.has(n.id));
        const inSearch = matchesQuery(n);
        const df = depthFactor(p.depth);
        const depthAlpha = 0.42 + df * 0.58;
        const baseAlpha = inFocus && inSearch ? depthAlpha : 0.11;
        const r = p.screenRadius;

        ctx.globalAlpha = baseAlpha;

        // Ambient halo for hubs, selected, and focused nodes
        if (n.kind === 'hub' || n.id === focusId || n.id === selectedIdRef.current) {
          const halo = ctx.createRadialGradient(p.sx, p.sy, r * 0.4, p.sx, p.sy, r * 2.6);
          halo.addColorStop(0, `${color}55`);
          halo.addColorStop(1, `${color}00`);
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, r * 2.6, 0, Math.PI * 2);
          ctx.fillStyle = halo;
          ctx.fill();
        }

        // Lit 3D sphere gradient
        const sphere = ctx.createRadialGradient(p.sx - r * 0.32, p.sy - r * 0.32, r * 0.1, p.sx, p.sy, r);
        sphere.addColorStop(0, '#ffffff');
        sphere.addColorStop(0.28, color);
        sphere.addColorStop(1, `${color}cc`);
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
        ctx.fillStyle = sphere;
        ctx.fill();

        // Crisp focus ring on selected or hovered node
        if (n.id === selectedIdRef.current || n.id === hoveredIdRef.current) {
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, r + 3.5, 0, Math.PI * 2);
          ctx.lineWidth = n.id === selectedIdRef.current ? 2 : 1.4;
          ctx.strokeStyle = n.id === selectedIdRef.current ? palette.textPrimary : palette.accent;
          ctx.stroke();
        }
      }

      // 3. De-cluttered screen-space labels (collision-checked, priority-ordered)
      ctx.globalAlpha = 1;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      const labelCandidates = projected
        .map((p) => {
          const n = p.node;
          const isSelected = n.id === selectedIdRef.current;
          const isHovered = n.id === hoveredIdRef.current;
          const isNeighbor = Boolean(focusNeighbors?.has(n.id));
          const isMatch = normalizedQuery.length > 0 && matchesQuery(n);
          const isHub = n.kind === 'hub';
          let priority = 0;
          if (isSelected) priority = 100;
          else if (isHovered) priority = 90;
          else if (isMatch) priority = 75;
          else if (isHub) priority = 60;
          else if (isNeighbor) priority = 50;
          else if (p.scale >= 0.78 && !focusId) priority = 20 + depthFactor(p.depth) * 15;
          return { p, priority, isSelected, isHovered, isHub, isMatch, isNeighbor };
        })
        .filter((c) => c.priority > 0)
        .sort((a, b) => b.priority - a.priority);

      const placedBoxes: LabelBox[] = [];
      for (const item of labelCandidates) {
        const { p, isSelected, isHovered, isHub, isMatch } = item;
        const n = p.node;
        const fontSize = Math.round(Math.max(10, Math.min(13, isHub || isSelected ? 12 : 11)) * Math.pow(p.scale, 0.12));
        const fontWeight = isHub || isSelected || isHovered ? 600 : 500;
        ctx.font = `${fontWeight} ${fontSize}px ${palette.fontSans}`;
        const label = n.label.length > 26 ? `${n.label.slice(0, 24)}…` : n.label;
        const textWidth = ctx.measureText(label).width;
        const tx = p.sx;
        const ty = p.sy + p.screenRadius + 5;
        const padX = 5;
        const box: LabelBox = {
          x1: tx - textWidth / 2 - padX,
          y1: ty - 1,
          x2: tx + textWidth / 2 + padX,
          y2: ty + fontSize + 3,
        };
        const forceShow = isSelected || isHovered;
        if (!forceShow && placedBoxes.some((other) => boxesOverlap(box, other))) {
          continue;
        }
        placedBoxes.push(box);

        // Subtle pill backing for crisp legibility in both themes
        ctx.globalAlpha = isSelected || isHovered || isMatch ? 0.92 : 0.78 * (0.55 + depthFactor(p.depth) * 0.45);
        ctx.fillStyle = palette.canvasBg;
        ctx.beginPath();
        ctx.roundRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1, 5);
        ctx.fill();

        ctx.globalAlpha = isSelected || isHovered || isMatch || isHub ? 1 : 0.72 + depthFactor(p.depth) * 0.28;
        ctx.fillStyle = isHub || isSelected || isHovered || isMatch ? palette.textPrimary : palette.textSecondary;
        ctx.fillText(label, tx, ty + 1);
      }

      ctx.globalAlpha = 1;
      if (needsNext) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    const scheduleFrame = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(draw);
    };
    scheduleFrameRef.current = scheduleFrame;

    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) observer.observe(canvas.parentElement);

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [graph, adjacency, hiddenKinds, normalizedQuery, theme]);

  const getPointerPos = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { sx: event.clientX - rect.left, sy: event.clientY - rect.top };
  };

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const { sx, sy } = getPointerPos(event);
    const hit = findProjectedNodeAt(projectedRef.current, sx, sy);
    event.currentTarget.setPointerCapture(event.pointerId);
    cameraAnimatingRef.current = false;

    if (hit && !event.shiftKey && event.button === 0) {
      hit.node.pinned = true;
      dragStateRef.current = {
        mode: 'node',
        node: hit.node,
        nodeDepth: hit.depth,
        moved: false,
        lastX: sx,
        lastY: sy,
      };
      setSelectedId(hit.node.id);
    } else if (event.shiftKey || event.button === 2 || event.button === 1) {
      dragStateRef.current = {
        mode: 'pan',
        node: null,
        nodeDepth: cameraRef.current.distance,
        moved: false,
        lastX: sx,
        lastY: sy,
      };
    } else {
      dragStateRef.current = {
        mode: 'orbit',
        node: null,
        nodeDepth: cameraRef.current.distance,
        moved: false,
        lastX: sx,
        lastY: sy,
      };
    }
    scheduleFrameRef.current();
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const { sx, sy } = getPointerPos(event);
    const drag = dragStateRef.current;
    const dx = sx - drag.lastX;
    const dy = sy - drag.lastY;
    drag.lastX = sx;
    drag.lastY = sy;

    if (drag.mode === 'orbit') {
      if (Math.abs(dx) + Math.abs(dy) > 0) drag.moved = true;
      cameraRef.current.yaw += dx * 0.0065;
      cameraRef.current.pitch = Math.max(
        CAMERA_MIN_PITCH,
        Math.min(CAMERA_MAX_PITCH, cameraRef.current.pitch + dy * 0.0065),
      );
      goalCameraRef.current = { ...cameraRef.current };
      scheduleFrameRef.current();
      return;
    }

    if (drag.mode === 'pan') {
      if (Math.abs(dx) + Math.abs(dy) > 0) drag.moved = true;
      const worldDelta = unprojectDeltaToWorld3D(-dx, -dy, drag.nodeDepth, cameraRef.current);
      cameraRef.current.targetX += worldDelta.x;
      cameraRef.current.targetY += worldDelta.y;
      cameraRef.current.targetZ += worldDelta.z;
      goalCameraRef.current = { ...cameraRef.current };
      scheduleFrameRef.current();
      return;
    }

    if (drag.mode === 'node' && drag.node) {
      if (Math.abs(dx) + Math.abs(dy) > 1) drag.moved = true;
      const worldDelta = unprojectDeltaToWorld3D(dx, dy, drag.nodeDepth, cameraRef.current);
      drag.node.x += worldDelta.x;
      drag.node.y += worldDelta.y;
      drag.node.z += worldDelta.z;
      alphaRef.current = Math.max(alphaRef.current, 0.22);
      scheduleFrameRef.current();
      return;
    }

    const hit = findProjectedNodeAt(projectedRef.current, sx, sy);
    const nextHover = hit?.node.id ?? null;
    if (nextHover !== hoveredIdRef.current) {
      hoveredIdRef.current = nextHover;
      scheduleFrameRef.current();
    }
  };

  const endPointer = (event: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (drag.mode === 'node' && drag.node) {
      drag.node.pinned = false;
      if (!drag.moved) {
        focusNodeIn3D(drag.node.id);
      }
    }
    drag.mode = 'none';
    drag.node = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleWheel = (event: WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 0.88 : 1.14;
    const next = Math.max(CAMERA_MIN_DISTANCE, Math.min(CAMERA_MAX_DISTANCE, cameraRef.current.distance * factor));
    cameraRef.current.distance = next;
    goalCameraRef.current.distance = next;
    cameraAnimatingRef.current = false;
    scheduleFrameRef.current();
  };

  const handleContextMenu = (event: MouseEvent<HTMLCanvasElement>) => {
    event.preventDefault();
  };

  const zoomBy = (factor: number) => {
    const next = Math.max(CAMERA_MIN_DISTANCE, Math.min(CAMERA_MAX_DISTANCE, cameraRef.current.distance * factor));
    goalCameraRef.current = { ...cameraRef.current, distance: next };
    cameraAnimatingRef.current = true;
    scheduleFrameRef.current();
  };

  const resetView = () => {
    goalCameraRef.current = createDefaultCamera3D();
    cameraAnimatingRef.current = true;
    alphaRef.current = 0.45;
    scheduleFrameRef.current();
  };

  const toggleKind = (kind: GraphNodeKind) => {
    setHiddenKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const selectedNode = selectedId ? (nodeMap.get(selectedId) ?? null) : null;
  const selectedKanbanLink = selectedNode ? buildKanbanLinkFromGraphNode(selectedNode) : null;
  const selectedNeighbors = selectedNode
    ? [...(adjacency.get(selectedNode.id) ?? [])]
        .map((nid) => nodeMap.get(nid))
        .filter((n): n is NonNullable<typeof n> => Boolean(n))
    : [];

  return (
    <div className="graph-page">
      <PageHeader
        title="Mapa mental"
        description="Navegación 3D local entre proyectos, tareas, notas, recuerdos, RAG, recordatorios y automatizaciones."
        actionItems={[
          { id: 'refresh', label: 'Actualizar', icon: RefreshCw, onClick: () => void reload(), disabled: loading },
        ]}
      />

      {loading && !graph && <Loader label="Construyendo mapa mental 3D…" layout="block" />}
      {error && !graph && <ErrorState message={error} onRetry={() => void reload()} />}
      {graph && graph.nodes.length <= 1 && (
        <EmptyState
          title="Todavía no hay entidades conectadas"
          description="Creá notas, recuerdos, proyectos o tareas desde el Chat o Productividad para ver cómo se conectan acá."
        />
      )}

      {graph && graph.nodes.length > 1 && (
        <>
          <div className="graph-page__toolbar">
            <div className="graph-page__search">
              <Input
                icon={Search}
                type="search"
                size="sm"
                placeholder="Buscar nodo, etiqueta o texto…"
                aria-label="Buscar en mapa mental"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="graph-page__filters">
              {ALL_KINDS.map((kind) => {
                const active = !hiddenKinds.has(kind);
                return (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={active}
                    className={`graph-page__pill ${active ? 'graph-page__pill--active' : 'graph-page__pill--off'}`}
                    onClick={() => toggleKind(kind)}
                  >
                    <span className="graph-page__dot" data-kind={kind} />
                    {KIND_LABELS[kind]}
                  </button>
                );
              })}
            </div>
            <div className="graph-page__controls">
              <IconButton
                icon={autoOrbit ? Pause : Orbit}
                label={autoOrbit ? 'Pausar órbita automática' : 'Activar órbita automática'}
                variant="subtle"
                size="sm"
                pressed={autoOrbit}
                onClick={() => setAutoOrbit((prev) => !prev)}
              />
              <IconButton icon={Plus} label="Acercar" variant="subtle" size="sm" onClick={() => zoomBy(0.8)} />
              <IconButton icon={Minus} label="Alejar" variant="subtle" size="sm" onClick={() => zoomBy(1.25)} />
              <IconButton icon={LocateFixed} label="Centrar vista 3D" variant="subtle" size="sm" onClick={resetView} />
            </div>
          </div>

          <div className="graph-page__body">
            <div className="graph-page__canvas-wrap">
              <canvas
                ref={canvasRef}
                className="graph-page__canvas"
                aria-label="Mapa mental interactivo en 3D"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={endPointer}
                onPointerCancel={endPointer}
                onWheel={handleWheel}
                onContextMenu={handleContextMenu}
              />
              <div className="graph-page__hint">
                Arrastrá para orbitar · Shift+arrastrar para mover · Rueda para zoom
              </div>
              <div className="graph-page__stats">
                <span>{graph.nodes.length} nodos</span>
                <span>·</span>
                <span>{graph.edges.length} enlaces</span>
                <span>·</span>
                <span>{graph.stats.notes} notas</span>
                <span>·</span>
                <span>{graph.stats.memories} recuerdos</span>
                <span>·</span>
                <span>{graph.stats.tasks} tareas</span>
                <span>·</span>
                <span>{graph.stats.projects} proyectos</span>
              </div>
            </div>

            <div className="graph-page__inspector">
              <Card title={selectedNode ? selectedNode.label : 'Inspector'}>
                {!selectedNode ? (
                  <p className="graph-page__snippet">
                    Hacé clic en cualquier nodo para enfocarlo en 3D, ver su detalle y recorrer sus conexiones.
                    Arrastrá el fondo para orbitar alrededor de la constelación.
                  </p>
                ) : (
                  <div className="graph-page__inspector-content">
                    <div className="graph-page__meta">
                      <StatusBadge label={KIND_LABELS[selectedNode.kind]} variant="info" size="sm" />
                      {selectedNode.status && <StatusBadge label={selectedNode.status} variant="neutral" size="sm" />}
                    </div>
                    {selectedNode.snippet && <p className="graph-page__snippet">{selectedNode.snippet}</p>}
                    {selectedNode.tags && selectedNode.tags.length > 0 && (
                      <div className="graph-page__meta">
                        {selectedNode.tags.map((tag) => (
                          <StatusBadge key={tag} label={`#${tag}`} variant="neutral" size="sm" />
                        ))}
                      </div>
                    )}
                    {selectedKanbanLink && (
                      <Button
                        variant="primary"
                        size="sm"
                        icon={KanbanSquare}
                        fullWidth
                        onClick={() => navigate(selectedKanbanLink.to)}
                      >
                        {selectedKanbanLink.label}
                      </Button>
                    )}
                    {selectedNeighbors.length > 0 && (
                      <div className="graph-page__neighbors">
                        <span className="graph-page__snippet">Conexiones ({selectedNeighbors.length})</span>
                        {selectedNeighbors.slice(0, 18).map((neighbor) => (
                          <button
                            key={neighbor.id}
                            type="button"
                            className="graph-page__neighbor-btn"
                            onClick={() => selectAndFocus(neighbor.id)}
                          >
                            <span className="graph-page__dot" data-kind={neighbor.kind} />
                            <span className="graph-page__neighbor-label">{neighbor.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
