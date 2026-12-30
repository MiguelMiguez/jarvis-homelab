import type { AgentRegistry } from '../agents/agent-registry.js';
import type { AgentProfile, AgentSelector } from '../agents/agent.types.js';
import type { ExecutionPlanStage, ExecutionPlanTrace } from './chat-trace.types.js';
import {
  extractExpectedMutationCount,
  extractStructuredListItems,
  hasMutationIntent,
} from './mutation-guard.js';

export const BATCH_STAGE_SIZE = 2;
export const MAX_PLAN_STAGES = 8;

const ACTION_VERB_CLAUSE_RE =
  /\b(revisa|revisame|revisar|revises|consulta|consultame|consultar|busca|buscame|buscar|busques|investiga|investigar|lista|listame|listar|mostra|mostrame|mostrar|crea|creame|crear|crees|genera|generame|generar|agrega|agregame|agregar|anade|edita|editame|editar|modifica|modificame|modificar|actualiza|actualizame|actualizar|elimina|eliminame|eliminar|borra|borrame|borrar|guarda|guardame|guardar|guardes|subi|subime|subilo|subir|carga|cargalo|cargar|publica|publicar|comparti|compartir|recorda|recordame|acordame|programa|programame|agenda|agendame|prende|prendeme|apaga|apagame|enciende|cancela|cancelame|reinicia|reiniciame|manda|mandame|envia|enviame|enviar|envies|notifica|notificame|avisa|avisame|resumi|resumime|resumir|lee|leeme|leer|compara|comparar)\b/;

const SEQUENTIAL_MARKER_RE =
  /\b(?:luego|despues|después|a continuacion|a continuación|y por ultimo|y por último|por ultimo|por último|finalmente|tambien|también|ademas|además)\b/i;

const MULTI_OBJECTIVE_SPLIT_RE =
  /(?:;\s+|\s+(?:y\s+)?(?:luego|despues|después|a continuacion|a continuación|por ultimo|por último|finalmente)\s+|\s*\n+\s*)/i;

export interface StageExecutionSpec {
  id: string;
  agent: AgentProfile;
  /** Prompt sent specifically for this stage (previous verified ledger is appended at runtime). */
  prompt: string;
  expectedMutations: number;
  maxSteps: number;
  isBatchStage: boolean;
}

export interface ExecutionPlanBuildInput {
  userMessage: string;
  requestedAgentId?: AgentSelector;
  primaryAgent: AgentProfile;
  recentUserMessages: readonly string[];
  hasTools: boolean;
  voiceMode: boolean;
  agents?: AgentRegistry;
}

export interface ExecutionPlanBuildResult {
  plan: ExecutionPlanTrace;
  stageSpecs: Map<string, StageExecutionSpec>;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim();
}

function truncateObjective(text: string, max = 140): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max - 1)}…`;
}

function stripLeadingIndex(item: string): string {
  return item.replace(/^(?:\d+[.)]\s+|[-*•]\s+)/, '').trim();
}

function looksLikeActionClause(text: string): boolean {
  const norm = normalizeText(text);
  if (norm.length < 6) return false;
  return ACTION_VERB_CLAUSE_RE.test(norm);
}

function capBatchChunks(items: string[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < items.length; i += BATCH_STAGE_SIZE) {
    chunks.push(items.slice(i, i + BATCH_STAGE_SIZE));
  }
  if (chunks.length <= MAX_PLAN_STAGES) return chunks;
  const kept = chunks.slice(0, MAX_PLAN_STAGES - 1);
  kept.push(chunks.slice(MAX_PLAN_STAGES - 1).flat());
  return kept;
}

function buildDirectPlan(input: ExecutionPlanBuildInput, reason: string): ExecutionPlanBuildResult {
  const expectedMutations = input.hasTools ? extractExpectedMutationCount(input.userMessage) : 0;
  const stage: ExecutionPlanStage = {
    id: 'stage_1',
    index: 0,
    title: 'Ejecución directa',
    objective: truncateObjective(input.userMessage),
    agentId: input.primaryAgent.id,
    agentName: input.primaryAgent.name,
    ...(expectedMutations > 0 && { expectedMutations }),
    status: 'pending',
  };
  const stageSpecs = new Map<string, StageExecutionSpec>([
    [
      stage.id,
      {
        id: stage.id,
        agent: input.primaryAgent,
        prompt: input.userMessage,
        expectedMutations,
        maxSteps: Math.max(input.primaryAgent.maxSteps, expectedMutations > 0 ? Math.min(10, expectedMutations + 4) : 6),
        isBatchStage: false,
      },
    ],
  ]);
  return {
    plan: {
      strategy: 'direct',
      reason,
      totalStages: 1,
      stages: [stage],
    },
    stageSpecs,
  };
}

function extractDistinctObjectiveClauses(userMessage: string): string[] {
  const rawParts = userMessage
    .split(MULTI_OBJECTIVE_SPLIT_RE)
    .map((p) => p.replace(/^(?:primero[,:\s]+)/i, '').trim())
    .filter((p) => p.length >= 6);
  if (rawParts.length < 2) return [];
  if (rawParts.length <= MAX_PLAN_STAGES) return rawParts;
  return [...rawParts.slice(0, MAX_PLAN_STAGES - 1), rawParts.slice(MAX_PLAN_STAGES - 1).join('\n')];
}

function hasMultipleDomains(
  clauses: readonly string[],
  agents: AgentRegistry,
  requestedAgentId?: AgentSelector,
): boolean {
  if (requestedAgentId && requestedAgentId !== 'auto') return false;
  const resolvedIds = new Set<string>();
  for (const clause of clauses) {
    const resolved = agents.resolve('auto', clause);
    if (resolved.id !== 'orchestrator') {
      resolvedIds.add(resolved.id);
    }
  }
  return resolvedIds.size >= 2;
}

/**
 * Deterministic multi-objective / batch execution planner (zero extra LLM calls).
 * Splits large mutation batches into compact 2-item stages and multi-domain prompts into
 * specialist-scoped sequential stages so small local models stay grounded and avoid hallucinations.
 */
export function buildExecutionPlan(input: ExecutionPlanBuildInput): ExecutionPlanBuildResult {
  if (input.voiceMode) {
    return buildDirectPlan(input, 'Modo voz activo: respuesta directa y acotada en un solo paso.');
  }
  if (!input.hasTools) {
    return buildDirectPlan(input, 'No hay herramientas habilitadas en este turno; ejecución conversacional directa.');
  }

  const structuredList = extractStructuredListItems(input.userMessage);
  const expectedTotal = extractExpectedMutationCount(input.userMessage);

  // 1) Multi-objective numbered/bulleted list where >= 2 items carry their own action verb (and possibly different domains).
  if (structuredList && structuredList.items.length >= 2 && input.agents) {
    const cleanedItems = structuredList.items.map(stripLeadingIndex);
    const itemsWithActionVerb = cleanedItems.filter(looksLikeActionClause).length;
    const multiDomainList = hasMultipleDomains(cleanedItems, input.agents, input.requestedAgentId);

    if (itemsWithActionVerb >= 2 && (multiDomainList || !hasMutationIntent(structuredList.preamble))) {
      const stages: ExecutionPlanStage[] = [];
      const stageSpecs = new Map<string, StageExecutionSpec>();
      const capped = cleanedItems.slice(0, MAX_PLAN_STAGES);
      if (cleanedItems.length > MAX_PLAN_STAGES) {
        capped[MAX_PLAN_STAGES - 1] = cleanedItems.slice(MAX_PLAN_STAGES - 1).join('\n');
      }

      const priorClauses: string[] = structuredList.preamble ? [structuredList.preamble] : [];
      for (let i = 0; i < capped.length; i++) {
        const objectiveText = capped[i]!;
        const id = `stage_${i + 1}`;
        const stageRecentContext = [...priorClauses.slice(-2).reverse(), ...input.recentUserMessages];
        const resolved = input.agents.resolve(input.requestedAgentId, objectiveText, stageRecentContext);
        priorClauses.push(objectiveText);
        const stageExpected = extractExpectedMutationCount(objectiveText);
        const promptParts = [
          structuredList.preamble ? `Contexto general: ${structuredList.preamble}` : '',
          `Objetivo de esta etapa (${i + 1}/${capped.length}):`,
          objectiveText,
          'Completá únicamente este objetivo usando las herramientas reales disponibles. No inventes ni ejecutes objetivos de otras etapas.',
        ].filter(Boolean);

        stages.push({
          id,
          index: i,
          title: `Objetivo ${i + 1}/${capped.length}`,
          objective: truncateObjective(objectiveText),
          agentId: resolved.id,
          agentName: resolved.name,
          ...(stageExpected > 0 && { expectedMutations: stageExpected }),
          status: 'pending',
        });
        stageSpecs.set(id, {
          id,
          agent: resolved,
          prompt: promptParts.join('\n\n'),
          expectedMutations: stageExpected,
          maxSteps: Math.max(5, Math.min(10, (stageExpected || 1) + 4)),
          isBatchStage: false,
        });
      }

      return {
        plan: {
          strategy: 'staged_multi_objective',
          reason: `Se detectaron ${stages.length} objetivos independientes; cada uno se ejecuta con su especialista dedicado.`,
          totalStages: stages.length,
          stages,
        },
        stageSpecs,
      };
    }
  }

  // 2) Homogeneous structured mutation batch (>= 3 items) -> split into 2-item stages.
  if (structuredList && expectedTotal >= 3 && structuredList.items.length >= 3) {
    const chunks = capBatchChunks(structuredList.items);
    const stages: ExecutionPlanStage[] = [];
    const stageSpecs = new Map<string, StageExecutionSpec>();
    let offset = 1;

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!;
      const startNum = offset;
      const endNum = offset + chunk.length - 1;
      offset = endNum + 1;
      const id = `stage_${i + 1}`;
      const rangeLabel = startNum === endNum ? `ítem ${startNum}` : `ítems ${startNum}–${endNum}`;
      const preamble =
        structuredList.preamble || 'Ejecutá la acción solicitada para cada uno de los siguientes ítems.';
      const stagePrompt = [
        preamble,
        '',
        `En ESTA etapa procesá ÚNICAMENTE los siguientes ${chunk.length} ítem(s) (${rangeLabel} de ${structuredList.items.length}) usando llamadas nativas reales a la herramienta:`,
        ...chunk,
        '',
        'Al finalizar, listá brevemente solo los ítems efectivamente ejecutados en esta etapa.',
      ].join('\n');

      stages.push({
        id,
        index: i,
        title: `Lote ${i + 1}/${chunks.length} (${rangeLabel})`,
        objective: truncateObjective(chunk.map(stripLeadingIndex).join(' | ')),
        agentId: input.primaryAgent.id,
        agentName: input.primaryAgent.name,
        expectedMutations: chunk.length,
        status: 'pending',
      });
      stageSpecs.set(id, {
        id,
        agent: input.primaryAgent,
        prompt: stagePrompt,
        expectedMutations: chunk.length,
        maxSteps: Math.max(5, Math.min(10, chunk.length + 4)),
        isBatchStage: true,
      });
    }

    return {
      plan: {
        strategy: 'staged_batch',
        reason: `Lote de ${structuredList.items.length} ítems dividido en ${stages.length} etapas de hasta ${BATCH_STAGE_SIZE} ítems para evitar alucinaciones y asegurar ejecución real.`,
        totalStages: stages.length,
        stages,
      },
      stageSpecs,
    };
  }

  // 3) Multi-objective prose separated by sequential markers, semicolons, or newlines.
  if (input.agents && !structuredList) {
    const clauses = extractDistinctObjectiveClauses(input.userMessage);
    const hasSeqCue = SEQUENTIAL_MARKER_RE.test(input.userMessage) || input.userMessage.includes(';');
    const actionClauses = clauses.filter(looksLikeActionClause);
    const multiDomain = hasMultipleDomains(clauses, input.agents, input.requestedAgentId);

    if (clauses.length >= 2 && actionClauses.length >= 2 && (multiDomain || hasSeqCue)) {
      const stages: ExecutionPlanStage[] = [];
      const stageSpecs = new Map<string, StageExecutionSpec>();

      const priorClauses: string[] = [];
      for (let i = 0; i < clauses.length; i++) {
        const clause = clauses[i]!;
        const id = `stage_${i + 1}`;
        const stageRecentContext = [...priorClauses.slice(-2).reverse(), ...input.recentUserMessages];
        const resolved = input.agents.resolve(input.requestedAgentId, clause, stageRecentContext);
        priorClauses.push(clause);
        const stageExpected = extractExpectedMutationCount(clause);
        const promptParts = [
          `Objetivo de esta etapa (${i + 1}/${clauses.length}): ${clause}`,
          'Completá únicamente este objetivo usando las herramientas reales disponibles. No inventes ni ejecutes otras etapas.',
        ];

        stages.push({
          id,
          index: i,
          title: `Etapa ${i + 1}/${clauses.length}`,
          objective: truncateObjective(clause),
          agentId: resolved.id,
          agentName: resolved.name,
          ...(stageExpected > 0 && { expectedMutations: stageExpected }),
          status: 'pending',
        });
        stageSpecs.set(id, {
          id,
          agent: resolved,
          prompt: promptParts.join('\n\n'),
          expectedMutations: stageExpected,
          maxSteps: Math.max(5, Math.min(10, (stageExpected || 1) + 4)),
          isBatchStage: false,
        });
      }

      return {
        plan: {
          strategy: 'staged_multi_objective',
          reason: multiDomain
            ? `Se detectaron ${stages.length} objetivos en dominios distintos; se ejecutan en etapas secuenciales focalizadas.`
            : `Se detectaron ${stages.length} objetivos secuenciales; se ejecutan por etapas verificadas.`,
          totalStages: stages.length,
          stages,
        },
        stageSpecs,
      };
    }
  }

  return buildDirectPlan(
    input,
    expectedTotal > 0
      ? `Ejecución directa (${expectedTotal} ${expectedTotal === 1 ? 'acción esperada' : 'acciones esperadas'}) con verificación server-side.`
      : 'Consulta compacta resuelta en una sola etapa.',
  );
}
