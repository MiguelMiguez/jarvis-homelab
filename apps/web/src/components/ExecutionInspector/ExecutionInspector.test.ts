import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MessageExecutionTrace } from '../../interfaces';
import { ExecutionInspector } from './ExecutionInspector';

const SAMPLE_TRACE: MessageExecutionTrace = {
  version: 1,
  routing: {
    requested: 'auto',
    selectedAgentId: 'productivity',
    selectedAgentName: 'Proyectos, tareas y agenda',
    mode: 'auto',
    reason: 'Se eligió por coincidencia en: proyecto.',
    candidates: [
      { agentId: 'productivity', agentName: 'Proyectos, tareas y agenda', score: 2, matchedKeywords: ['proyecto', 'proyectos'] },
    ],
    offeredTools: ['productivity.create_project', 'productivity.list_projects'],
  },
  context: {
    historyMessagesIncluded: 4,
    historyMessagesAvailable: 6,
    toolPairsReinjected: 2,
    hasSummary: true,
    memoriesCount: 5,
    knowledgeChunksCount: 2,
    remindersCount: 1,
    locality: 'local',
    sensitivity: 'standard',
  },
  plan: {
    strategy: 'staged_batch',
    reason: 'Lote de 4 ítems dividido en 2 etapas de hasta 2 ítems.',
    totalStages: 2,
    stages: [
      {
        id: 'stage_1',
        index: 0,
        title: 'Lote 1/2 (ítems 1–2)',
        objective: 'ACA | ARGSOFT',
        agentId: 'productivity',
        agentName: 'Proyectos, tareas y agenda',
        expectedMutations: 2,
        status: 'completed',
        summary: '2 acción(es) ejecutada(s)',
        durationMs: 1200,
      },
      {
        id: 'stage_2',
        index: 1,
        title: 'Lote 2/2 (ítems 3–4)',
        objective: 'UNaB | Portfolio',
        agentId: 'productivity',
        agentName: 'Proyectos, tareas y agenda',
        expectedMutations: 2,
        status: 'completed',
        summary: '2 acción(es) ejecutada(s)',
        durationMs: 950,
      },
    ],
  },
  thinking: [{ blockId: 'stage_1_step_0', stageId: 'stage_1', step: 1, text: 'Voy a crear ACA y ARGSOFT.' }],
  toolCalls: [
    {
      callId: 'c1',
      toolId: 'productivity.create_project',
      arguments: { name: 'ACA' },
      status: 'succeeded',
      stageId: 'stage_1',
      durationMs: 120,
      resultPreview: '{"id":"p1","name":"ACA"}',
    },
  ],
  totalSteps: 3,
  totalDurationMs: 2150,
  verifiedMutations: 1,
  guardInterventions: 1,
};

describe('ExecutionInspector', () => {
  it('renders nothing when no trace or live state is provided', () => {
    expect(renderToStaticMarkup(createElement(ExecutionInspector, {}))).toBe('');
  });

  it('renders compact summary chips when collapsed and live thinking banner when in flight', () => {
    const html = renderToStaticMarkup(
      createElement(ExecutionInspector, {
        trace: SAMPLE_TRACE,
        inFlight: true,
        liveStatus: { phase: 'thinking', label: 'Etapa 1/2 · pensando…' },
        defaultExpanded: false,
      }),
    );
    expect(html).toContain('Etapa 1/2 · pensando…');
    expect(html).toContain('Proyectos, tareas y agenda');
    expect(html).toContain('Lote por etapas · 2/2');
    expect(html).toContain('Pensamiento (1)');
    expect(html).toContain('1 ok');
    expect(html).toContain('1 verif.');
    expect(html).toContain('aria-expanded="false"');
  });

  it('renders collapsible sections with plan stages when expanded', () => {
    const html = renderToStaticMarkup(
      createElement(ExecutionInspector, {
        trace: SAMPLE_TRACE,
        defaultExpanded: true,
      }),
    );
    expect(html).toContain('Plan de ejecución (Lote por etapas)');
    expect(html).toContain('Pensamiento del modelo (1)');
    expect(html).toContain('Herramientas ejecutadas (1)');
    expect(html).toContain('Recorrido y contexto (Automático)');
    expect(html).toContain('Lote 1/2 (ítems 1–2)');
    expect(html).toContain('Lote 2/2 (ítems 3–4)');
    expect(html).toContain('2 acción(es) ejecutada(s)');
  });
});
