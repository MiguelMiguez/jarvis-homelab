import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  GitBranch,
  Layers,
  Loader2,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type {
  ExecutionPlanStage,
  PlanStageStatus,
  PlanStrategy,
  RoutingMode,
  ToolExecutionTraceItem,
} from '../../interfaces';
import { cx } from '../../utils/classNames';
import type { ExecutionInspectorProps } from './types';
import './ExecutionInspector.css';

const STRATEGY_LABEL: Record<PlanStrategy, string> = {
  direct: 'Directo',
  staged_batch: 'Lote por etapas',
  staged_multi_objective: 'Multi-objetivo',
};

const ROUTING_MODE_LABEL: Record<RoutingMode, string> = {
  explicit: 'Manual',
  auto: 'Automático',
  continuation: 'Continuidad',
  fallback: 'General',
};

const STAGE_STATUS_LABEL: Record<PlanStageStatus, string> = {
  pending: 'Pendiente',
  running: 'Ejecutando',
  completed: 'Completada',
  failed: 'Fallida',
  awaiting_approval: 'Aprobación L2',
  skipped: 'Omitida',
};

function formatDuration(ms: number | undefined): string | null {
  if (ms === undefined || !Number.isFinite(ms)) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

function StageIcon({ status }: { status: PlanStageStatus }) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 className="exec-inspector__icon--success" aria-hidden="true" />;
    case 'running':
      return <Loader2 className="exec-inspector__spinner" aria-hidden="true" />;
    case 'failed':
      return <AlertCircle className="exec-inspector__icon--danger" aria-hidden="true" />;
    case 'awaiting_approval':
      return <ShieldCheck className="exec-inspector__icon--warning" aria-hidden="true" />;
    default:
      return <Clock className="exec-inspector__icon--muted" aria-hidden="true" />;
  }
}

function ToolRow({ item }: { item: ToolExecutionTraceItem }) {
  const [open, setOpen] = useState(false);
  const duration = formatDuration(item.durationMs);
  const hasArgs = Object.keys(item.arguments ?? {}).length > 0;
  const hasDetails = hasArgs || Boolean(item.resultPreview) || Boolean(item.message) || Boolean(item.approvalId);

  return (
    <div className={cx('exec-inspector__tool-item', `exec-inspector__tool-item--${item.status}`)}>
      <button
        type="button"
        className="exec-inspector__tool-header"
        onClick={() => hasDetails && setOpen((v) => !v)}
        aria-expanded={hasDetails ? open : undefined}
        disabled={!hasDetails}
      >
        <span className="exec-inspector__tool-left">
          {item.status === 'succeeded' && <CheckCircle2 className="exec-inspector__icon--success" aria-hidden="true" />}
          {item.status === 'pending_approval' && (
            <ShieldCheck className="exec-inspector__icon--warning" aria-hidden="true" />
          )}
          {item.status === 'failed' && <AlertCircle className="exec-inspector__icon--danger" aria-hidden="true" />}
          <code className="exec-inspector__tool-name">{item.toolId}</code>
          {item.stageId && <span className="exec-inspector__tiny-tag">{item.stageId.replace('stage_', 'E')}</span>}
        </span>
        <span className="exec-inspector__tool-right">
          {duration && <span className="exec-inspector__muted">{duration}</span>}
          {hasDetails && (open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />)}
        </span>
      </button>
      {open && hasDetails && (
        <div className="exec-inspector__tool-body">
          {hasArgs && (
            <div className="exec-inspector__detail-block">
              <span className="exec-inspector__detail-label">Argumentos</span>
              <pre className="exec-inspector__pre">{JSON.stringify(item.arguments, null, 2)}</pre>
            </div>
          )}
          {item.resultPreview && (
            <div className="exec-inspector__detail-block">
              <span className="exec-inspector__detail-label">Resultado verificado</span>
              <pre className="exec-inspector__pre">{item.resultPreview}</pre>
            </div>
          )}
          {item.approvalId && (
            <div className="exec-inspector__detail-block">
              <span className="exec-inspector__detail-label">Aprobación humana requerida</span>
              <span className="exec-inspector__muted">ID: {item.approvalId}</span>
            </div>
          )}
          {item.message && (
            <div className="exec-inspector__detail-block">
              <span className="exec-inspector__detail-label">{item.errorCode ? `Error (${item.errorCode})` : 'Detalle'}</span>
              <span className="exec-inspector__detail-text">{item.message}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StageRow({
  stage,
  tools,
}: {
  stage: ExecutionPlanStage;
  tools: ToolExecutionTraceItem[];
}) {
  const duration = formatDuration(stage.durationMs);
  return (
    <li className={cx('exec-inspector__stage', `exec-inspector__stage--${stage.status}`)}>
      <span className="exec-inspector__stage-marker">
        <StageIcon status={stage.status} />
      </span>
      <div className="exec-inspector__stage-content">
        <div className="exec-inspector__stage-head">
          <span className="exec-inspector__stage-title">{stage.title}</span>
          <span className="exec-inspector__stage-meta">
            <span className="exec-inspector__tiny-tag">{stage.agentName}</span>
            <span className={cx('exec-inspector__status-pill', `exec-inspector__status-pill--${stage.status}`)}>
              {STAGE_STATUS_LABEL[stage.status]}
            </span>
            {duration && <span className="exec-inspector__muted">{duration}</span>}
          </span>
        </div>
        <p className="exec-inspector__stage-objective">{stage.objective}</p>
        {(stage.summary || stage.error) && (
          <p className={cx('exec-inspector__stage-note', stage.error && 'exec-inspector__icon--danger')}>
            {stage.error ?? stage.summary}
          </p>
        )}
        {tools.length > 0 && (
          <div className="exec-inspector__stage-tools">
            {tools.map((t) => (
              <span
                key={t.callId}
                className={cx('exec-inspector__tiny-tag', `exec-inspector__tiny-tag--${t.status}`)}
              >
                {t.toolId}
              </span>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

function LivePhaseIcon({ phase }: { phase: NonNullable<ExecutionInspectorProps['liveStatus']>['phase'] }) {
  if (phase === 'thinking') return <Brain className="exec-inspector__pulse" aria-hidden="true" />;
  if (phase === 'synthesizing') return <Sparkles className="exec-inspector__pulse" aria-hidden="true" />;
  return <Loader2 className="exec-inspector__spinner" aria-hidden="true" />;
}

/**
 * Collapsible execution trace inspector rendered above assistant messages:
 * live thinking/phase status bar while generating, plus 4 independent collapsible sections:
 * Plan, Thinking, Tools, and Routing/Context threading.
 */
export const ExecutionInspector = ({
  trace,
  liveStatus,
  inFlight = false,
  defaultExpanded,
}: ExecutionInspectorProps) => {
  const isMultiStage = (trace?.plan.stages.length ?? 0) > 1;
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded ?? (inFlight && isMultiStage));
  const [openSection, setOpenSection] = useState<'plan' | 'thinking' | 'tools' | 'routing' | null>(
    isMultiStage ? 'plan' : (trace?.thinking.length ?? 0) > 0 ? 'thinking' : 'tools',
  );
  const [elapsedSec, setElapsedSec] = useState(0);
  const panelId = useId();

  useEffect(() => {
    if (!inFlight) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [inFlight]);

  if (!trace && !liveStatus && !inFlight) return null;

  const toolCalls = trace?.toolCalls ?? [];
  const succeededTools = toolCalls.filter((t) => t.status === 'succeeded').length;
  const pendingTools = toolCalls.filter((t) => t.status === 'pending_approval').length;
  const failedTools = toolCalls.filter((t) => t.status === 'failed').length;
  const thinkingCount = trace?.thinking.length ?? 0;
  const stages = trace?.plan.stages ?? [];
  const completedStages = stages.filter(
    (s) => s.status === 'completed' || s.status === 'awaiting_approval',
  ).length;
  const totalDuration = formatDuration(trace?.totalDurationMs);

  const toggleSection = (key: 'plan' | 'thinking' | 'tools' | 'routing') => {
    setOpenSection((prev) => (prev === key ? null : key));
  };

  return (
    <section className="exec-inspector" aria-label="Traza de ejecución de JARVIS">
      {inFlight && (
        <output className="exec-inspector__live" aria-live="polite">
          <span className="exec-inspector__live-left">
            <LivePhaseIcon phase={liveStatus?.phase ?? 'thinking'} />
            <span className="exec-inspector__live-label">{liveStatus?.label ?? 'Pensando…'}</span>
          </span>
          {elapsedSec > 0 && <span className="exec-inspector__live-time">{elapsedSec} s</span>}
        </output>
      )}

      {trace && (
        <>
          <button
            type="button"
            className="exec-inspector__toggle"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            aria-controls={panelId}
          >
            <span className="exec-inspector__chips">
              <span className="exec-inspector__chip exec-inspector__chip--accent">
                <Compass aria-hidden="true" />
                {trace.routing.selectedAgentName}
              </span>
              {isMultiStage && (
                <span className="exec-inspector__chip">
                  <Layers aria-hidden="true" />
                  {STRATEGY_LABEL[trace.plan.strategy]} · {completedStages}/{stages.length}
                </span>
              )}
              {thinkingCount > 0 && (
                <span className="exec-inspector__chip">
                  <Brain aria-hidden="true" />
                  Pensamiento ({thinkingCount})
                </span>
              )}
              {toolCalls.length > 0 && (
                <span
                  className={cx(
                    'exec-inspector__chip',
                    failedTools > 0
                      ? 'exec-inspector__chip--danger'
                      : pendingTools > 0
                        ? 'exec-inspector__chip--warning'
                        : 'exec-inspector__chip--success',
                  )}
                >
                  <Wrench aria-hidden="true" />
                  {succeededTools} ok
                  {pendingTools > 0 ? ` · ${pendingTools} L2` : ''}
                  {failedTools > 0 ? ` · ${failedTools} err` : ''}
                </span>
              )}
              {trace.guardInterventions > 0 && (
                <span className="exec-inspector__chip exec-inspector__chip--warning">
                  <ShieldCheck aria-hidden="true" />
                  {trace.guardInterventions} verif.
                </span>
              )}
              {totalDuration && !inFlight && <span className="exec-inspector__muted">{totalDuration}</span>}
            </span>
            <span className="exec-inspector__chevron" aria-hidden="true">
              {expanded ? <ChevronDown /> : <ChevronRight />}
            </span>
          </button>

          {expanded && (
            <div id={panelId} className="exec-inspector__panel">
              {/* 1. Plan de ejecución */}
              <div className="exec-inspector__section">
                <button
                  type="button"
                  className="exec-inspector__section-toggle"
                  onClick={() => toggleSection('plan')}
                  aria-expanded={openSection === 'plan'}
                >
                  <span className="exec-inspector__section-title">
                    <Layers aria-hidden="true" />
                    Plan de ejecución ({STRATEGY_LABEL[trace.plan.strategy]})
                  </span>
                  {openSection === 'plan' ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                </button>
                {openSection === 'plan' && (
                  <div className="exec-inspector__section-body">
                    <p className="exec-inspector__reason">{trace.plan.reason}</p>
                    <ol className="exec-inspector__stages">
                      {stages.map((stage) => (
                        <StageRow
                          key={stage.id}
                          stage={stage}
                          tools={toolCalls.filter((t) => t.stageId === stage.id)}
                        />
                      ))}
                    </ol>
                  </div>
                )}
              </div>

              {/* 2. Pensamiento */}
              {thinkingCount > 0 && (
                <div className="exec-inspector__section">
                  <button
                    type="button"
                    className="exec-inspector__section-toggle"
                    onClick={() => toggleSection('thinking')}
                    aria-expanded={openSection === 'thinking'}
                  >
                    <span className="exec-inspector__section-title">
                      <Brain aria-hidden="true" />
                      Pensamiento del modelo ({thinkingCount})
                    </span>
                    {openSection === 'thinking' ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                  </button>
                  {openSection === 'thinking' && (
                    <div className="exec-inspector__section-body">
                      {trace.thinking.map((block) => (
                        <div key={block.blockId} className="exec-inspector__think-block">
                          <span className="exec-inspector__detail-label">
                            {block.stageId ? `${block.stageId.replace('stage_', 'Etapa ')} · ` : ''}Paso {block.step}
                          </span>
                          <pre className="exec-inspector__think-pre">{block.text}</pre>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 3. Herramientas */}
              {toolCalls.length > 0 && (
                <div className="exec-inspector__section">
                  <button
                    type="button"
                    className="exec-inspector__section-toggle"
                    onClick={() => toggleSection('tools')}
                    aria-expanded={openSection === 'tools'}
                  >
                    <span className="exec-inspector__section-title">
                      <Wrench aria-hidden="true" />
                      Herramientas ejecutadas ({toolCalls.length})
                    </span>
                    {openSection === 'tools' ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                  </button>
                  {openSection === 'tools' && (
                    <div className="exec-inspector__section-body">
                      {toolCalls.map((item) => (
                        <ToolRow key={item.callId} item={item} />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 4. Recorrido y contexto */}
              <div className="exec-inspector__section">
                <button
                  type="button"
                  className="exec-inspector__section-toggle"
                  onClick={() => toggleSection('routing')}
                  aria-expanded={openSection === 'routing'}
                >
                  <span className="exec-inspector__section-title">
                    <GitBranch aria-hidden="true" />
                    Recorrido y contexto ({ROUTING_MODE_LABEL[trace.routing.mode]})
                  </span>
                  {openSection === 'routing' ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                </button>
                {openSection === 'routing' && (
                  <div className="exec-inspector__section-body">
                    <p className="exec-inspector__reason">{trace.routing.reason}</p>

                    <div className="exec-inspector__kv-grid">
                      <span className="exec-inspector__kv-label">Historial hilado</span>
                      <span className="exec-inspector__kv-value">
                        {trace.context.historyMessagesIncluded}/{trace.context.historyMessagesAvailable} msgs
                        {trace.context.toolPairsReinjected > 0
                          ? ` · ${trace.context.toolPairsReinjected} llamadas previas reinyectadas`
                          : ''}
                      </span>
                      <span className="exec-inspector__kv-label">Resumen previo</span>
                      <span className="exec-inspector__kv-value">{trace.context.hasSummary ? 'Incluido' : 'No'}</span>
                      <span className="exec-inspector__kv-label">Memoria / RAG</span>
                      <span className="exec-inspector__kv-value">
                        {trace.context.memoriesCount} recuerdos · {trace.context.knowledgeChunksCount} fragmentos RAG ·{' '}
                        {trace.context.remindersCount} recordatorios
                      </span>
                      <span className="exec-inspector__kv-label">Privacidad / ruta</span>
                      <span className="exec-inspector__kv-value">
                        {trace.context.locality === 'local' ? '100 % local' : 'Nube'} · {trace.context.sensitivity}
                      </span>
                      <span className="exec-inspector__kv-label">Verificación</span>
                      <span className="exec-inspector__kv-value">
                        {trace.totalSteps} pasos · {trace.verifiedMutations} escrituras verificadas ·{' '}
                        {trace.guardInterventions} intervenciones del guard
                      </span>
                    </div>

                    {trace.routing.candidates.length > 0 && (
                      <div className="exec-inspector__detail-block">
                        <span className="exec-inspector__detail-label">Agentes evaluados</span>
                        <div className="exec-inspector__tag-list">
                          {trace.routing.candidates.map((c) => (
                            <span key={c.agentId} className="exec-inspector__tiny-tag">
                              {c.agentName} ({c.score}): {c.matchedKeywords.join(', ')}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {trace.routing.offeredTools.length > 0 && (
                      <div className="exec-inspector__detail-block">
                        <span className="exec-inspector__detail-label">
                          Herramientas ofrecidas ({trace.routing.offeredTools.length})
                        </span>
                        <div className="exec-inspector__tag-list">
                          {trace.routing.offeredTools.map((toolId) => (
                            <code key={toolId} className="exec-inspector__tiny-tag">
                              {toolId}
                            </code>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};
