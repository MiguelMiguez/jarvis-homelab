import { LocateFixed, Minus, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { IconButton } from '../../components/IconButton';
import { Loader } from '../../components/Loader';
import { PageHeader } from '../../components/PageHeader';
import { StatusBadge } from '../../components/StatusBadge';
import { useKnowledgeGraph } from '../../hooks/graph/useKnowledgeGraph';
import type { GraphNodeKind } from '../../interfaces';
import {
  buildAdjacency,
  buildSimNodes,
  findNodeAt,
  screenToWorld,
  stepSimulation,
  type GraphViewport,
  type SimNode,
} from './graphLayout';
import './GraphPage.css';

const KIND_META: Record<GraphNodeKind, { label: string; color: string }> = {
  hub: { label: 'Núcleos', color: '#f59e0b' },
  project: { label: 'Proyectos', color: '#a855f7' },
  task: { label: 'Tareas', color: '#3b82f6' },
  note: { label: 'Notas', color: '#10b981' },
  memory: { label: 'Recuerdos', color: '#f97316' },
  knowledge: { label: 'RAG', color: '#06b6d4' },
  reminder: { label: 'Recordatorios', color: '#ec4899' },
  automation: { label: 'Automatizaciones', color: '#eab308' },
  tag: { label: 'Etiquetas', color: '#94a3b8' },
};

const ALL_KINDS = Object.keys(KIND_META) as GraphNodeKind[];

/** Interactive Obsidian-style Mind Map visualizing all user entities and their relationships (ADR-0028). */
export const GraphPage = () => {
  const { graph, loading, error, reload } = useKnowledgeGraph();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const viewportRef = useRef<GraphViewport>({ offsetX: 0, offsetY: 0, scale: 1 });
  const dragStateRef = useRef<{
    mode: 'none' | 'pan' | 'node';
    node: SimNode | null;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ mode: 'none', node: null, startX: 0, startY: 0, origX: 0, origY: 0 });
  const alphaRef = useRef(1);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [hiddenKinds, setHiddenKinds] = useState<Set<GraphNodeKind>>(() => new Set());

  const adjacency = useMemo(() => buildAdjacency(graph?.edges ?? []), [graph]);
  const nodeMap = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    if (!graph) return;
    simNodesRef.current = buildSimNodes(graph.nodes);
    alphaRef.current = 1;
  }, [graph]);

  const normalizedQuery = search.trim().toLowerCase();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !graph) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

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
    };
    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) observer.observe(canvas.parentElement);

    const draw = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const nodes = simNodesRef.current;
      const edges = graph.edges;
      const vp = viewportRef.current;

      if (alphaRef.current > 0.02) {
        stepSimulation(nodes, edges, alphaRef.current);
        alphaRef.current *= 0.985;
      }

      const visibleIds = new Set<string>();
      for (const n of nodes) {
        if (hiddenKinds.has(n.kind)) continue;
        visibleIds.add(n.id);
      }

      const focusId = hoveredIdRef.current ?? selectedIdRef.current;
      const focusNeighbors = focusId ? (adjacency.get(focusId) ?? new Set<string>()) : null;
      const matchesQuery = (n: SimNode) =>
        !normalizedQuery ||
        n.label.toLowerCase().includes(normalizedQuery) ||
        (n.snippet?.toLowerCase().includes(normalizedQuery) ?? false) ||
        (n.tags?.some((t) => t.toLowerCase().includes(normalizedQuery)) ?? false);

      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(width / 2 + vp.offsetX, height / 2 + vp.offsetY);
      ctx.scale(vp.scale, vp.scale);

      const byId = new Map(nodes.map((n) => [n.id, n]));

      // Edges
      for (const edge of edges) {
        if (!visibleIds.has(edge.source) || !visibleIds.has(edge.target)) continue;
        const a = byId.get(edge.source);
        const b = byId.get(edge.target);
        if (!a || !b) continue;
        const active = !focusId || edge.source === focusId || edge.target === focusId;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = active ? 'rgba(148, 163, 184, 0.42)' : 'rgba(148, 163, 184, 0.07)';
        ctx.lineWidth = active && focusId ? 1.5 / Math.sqrt(vp.scale) : 0.9 / Math.sqrt(vp.scale);
        ctx.stroke();
      }

      // Nodes & labels
      for (const n of nodes) {
        if (!visibleIds.has(n.id)) continue;
        const color = KIND_META[n.kind].color;
        const inFocus = !focusId || n.id === focusId || Boolean(focusNeighbors?.has(n.id));
        const inSearch = matchesQuery(n);
        const alpha = inFocus && inSearch ? 1 : 0.14;

        ctx.globalAlpha = alpha;
        if (n.kind === 'hub' || n.id === focusId) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.radius * 2.1, 0, Math.PI * 2);
          ctx.fillStyle = `${color}28`;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        if (n.id === selectedIdRef.current) {
          ctx.lineWidth = 2.2 / Math.sqrt(vp.scale);
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }

        const showLabel =
          n.kind === 'hub' ||
          n.id === focusId ||
          Boolean(focusNeighbors?.has(n.id)) ||
          (normalizedQuery.length > 0 && inSearch) ||
          vp.scale >= 1.15;

        if (showLabel) {
          const fontSize = Math.max(9.5, Math.min(13, n.kind === 'hub' ? 12 : 10.5)) / Math.pow(vp.scale, 0.25);
          ctx.font = `${n.kind === 'hub' ? 600 : 400} ${fontSize}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = n.kind === 'hub' ? '#f8fafc' : '#cbd5e1';
          ctx.fillText(n.label, n.x, n.y + n.radius + 4);
        }
      }

      ctx.globalAlpha = 1;
      ctx.restore();
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [graph, adjacency, hiddenKinds, normalizedQuery]);

  const getPointerPos = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { sx: event.clientX - rect.left, sy: event.clientY - rect.top, w: rect.width, h: rect.height };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const { sx, sy, w, h } = getPointerPos(event);
    const world = screenToWorld(sx, sy, w, h, viewportRef.current);
    const hit = findNodeAt(
      simNodesRef.current.filter((n) => !hiddenKinds.has(n.kind)),
      world.x,
      world.y,
    );
    event.currentTarget.setPointerCapture(event.pointerId);
    if (hit) {
      hit.pinned = true;
      setSelectedId(hit.id);
      dragStateRef.current = { mode: 'node', node: hit, startX: sx, startY: sy, origX: hit.x, origY: hit.y };
    } else {
      dragStateRef.current = {
        mode: 'pan',
        node: null,
        startX: sx,
        startY: sy,
        origX: viewportRef.current.offsetX,
        origY: viewportRef.current.offsetY,
      };
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const { sx, sy, w, h } = getPointerPos(event);
    const drag = dragStateRef.current;
    if (drag.mode === 'node' && drag.node) {
      const world = screenToWorld(sx, sy, w, h, viewportRef.current);
      drag.node.x = world.x;
      drag.node.y = world.y;
      alphaRef.current = Math.max(alphaRef.current, 0.25);
      return;
    }
    if (drag.mode === 'pan') {
      viewportRef.current.offsetX = drag.origX + (sx - drag.startX);
      viewportRef.current.offsetY = drag.origY + (sy - drag.startY);
      return;
    }
    const world = screenToWorld(sx, sy, w, h, viewportRef.current);
    const hit = findNodeAt(
      simNodesRef.current.filter((n) => !hiddenKinds.has(n.kind)),
      world.x,
      world.y,
    );
    hoveredIdRef.current = hit?.id ?? null;
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragStateRef.current.node) {
      dragStateRef.current.node.pinned = false;
    }
    dragStateRef.current.mode = 'none';
    dragStateRef.current.node = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handleWheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    const next = Math.max(0.35, Math.min(3.5, viewportRef.current.scale * factor));
    viewportRef.current.scale = next;
  };

  const zoomBy = (factor: number) => {
    viewportRef.current.scale = Math.max(0.35, Math.min(3.5, viewportRef.current.scale * factor));
  };

  const resetView = () => {
    viewportRef.current = { offsetX: 0, offsetY: 0, scale: 1 };
    alphaRef.current = 0.85;
  };

  const toggleKind = (kind: GraphNodeKind) => {
    setHiddenKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const selectedNode = selectedId ? nodeMap.get(selectedId) ?? null : null;
  const selectedNeighbors = selectedNode
    ? [...(adjacency.get(selectedNode.id) ?? [])]
        .map((nid) => nodeMap.get(nid))
        .filter((n): n is NonNullable<typeof n> => Boolean(n))
    : [];

  return (
    <div className="graph-page">
      <PageHeader
        title="Mapa mental"
        description="Relaciones entre proyectos, tareas, notas, recuerdos, RAG, recordatorios y automatizaciones."
        actionItems={[
          { id: 'refresh', label: 'Actualizar', icon: RefreshCw, onClick: () => void reload(), disabled: loading },
        ]}
      />

      {loading && !graph && <Loader label="Construyendo mapa mental…" layout="block" />}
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
            <input
              type="search"
              className="graph-page__search"
              placeholder="Buscar nodo, etiqueta o texto…"
              aria-label="Buscar en mapa mental"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="graph-page__filters">
              {ALL_KINDS.map((kind) => {
                const active = !hiddenKinds.has(kind);
                return (
                  <button
                    key={kind}
                    type="button"
                    className={`graph-page__pill ${active ? 'graph-page__pill--active' : 'graph-page__pill--off'}`}
                    onClick={() => toggleKind(kind)}
                  >
                    <span className="graph-page__dot" style={{ backgroundColor: KIND_META[kind].color }} />
                    {KIND_META[kind].label}
                  </button>
                );
              })}
            </div>
            <div className="graph-page__controls">
              <IconButton icon={Plus} label="Acercar" onClick={() => zoomBy(1.2)} />
              <IconButton icon={Minus} label="Alejar" onClick={() => zoomBy(0.82)} />
              <IconButton icon={LocateFixed} label="Centrar vista" onClick={resetView} />
            </div>
          </div>

          <div className="graph-page__body">
            <div className="graph-page__canvas-wrap">
              <canvas
                ref={canvasRef}
                className="graph-page__canvas"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onWheel={handleWheel}
              />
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
                    Hacé clic en cualquier nodo para ver su detalle y navegar sus conexiones. Arrastrá para mover nodos o usá la rueda para hacer zoom.
                  </p>
                ) : (
                  <>
                    <div className="graph-page__meta">
                      <StatusBadge label={KIND_META[selectedNode.kind].label} variant="info" size="sm" />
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
                    {selectedNeighbors.length > 0 && (
                      <div className="graph-page__neighbors">
                        <span className="graph-page__snippet">Conexiones ({selectedNeighbors.length}):</span>
                        {selectedNeighbors.slice(0, 18).map((neighbor) => (
                          <button
                            key={neighbor.id}
                            type="button"
                            className="graph-page__neighbor-btn"
                            onClick={() => setSelectedId(neighbor.id)}
                          >
                            <span
                              className="graph-page__dot"
                              style={{ backgroundColor: KIND_META[neighbor.kind].color }}
                            />
                            {neighbor.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
