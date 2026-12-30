import type { AgentId, AgentSelector } from '../agents/agent.types.js';
import type { DataSensitivity, ProviderLocality } from '../ai/llm.types.js';

export type RoutingMode = 'explicit' | 'auto' | 'continuation' | 'fallback';

export interface RoutingCandidateTrace {
  agentId: AgentId;
  agentName: string;
  score: number;
  matchedKeywords: string[];
}

export interface SemanticToolCandidateTrace {
  toolId: string;
  score: number;
  source: 'semantic' | 'lexical' | 'hybrid';
}

export interface RoutingDecisionTrace {
  requested: AgentSelector;
  selectedAgentId: AgentId;
  selectedAgentName: string;
  mode: RoutingMode;
  reason: string;
  candidates: RoutingCandidateTrace[];
  composedAgents?: { id: AgentId; name: string }[];
  offeredTools: string[];
  semanticToolCandidates?: SemanticToolCandidateTrace[];
  unlockedTools?: string[];
  unconfiguredIntegrations?: string[];
}

export interface ContextThreadingTrace {
  historyMessagesIncluded: number;
  historyMessagesAvailable: number;
  toolPairsReinjected: number;
  hasSummary: boolean;
  memoriesCount: number;
  knowledgeChunksCount: number;
  remindersCount: number;
  historyBudgetChars?: number;
  toolSchemaChars?: number;
  locality: ProviderLocality;
  sensitivity: DataSensitivity;
}

export type PlanStrategy = 'direct' | 'staged_batch' | 'staged_multi_objective';

export type PlanStageStatus = 'pending' | 'running' | 'completed' | 'failed' | 'awaiting_approval' | 'skipped';

export interface ExecutionPlanStage {
  id: string;
  index: number;
  title: string;
  objective: string;
  agentId: AgentId;
  agentName: string;
  expectedMutations?: number;
  status: PlanStageStatus;
  summary?: string;
  error?: string;
  durationMs?: number;
}

export interface ExecutionPlanTrace {
  strategy: PlanStrategy;
  reason: string;
  totalStages: number;
  stages: ExecutionPlanStage[];
}

export type ToolTraceStatus = 'succeeded' | 'pending_approval' | 'deferred' | 'failed';

export interface ToolExecutionTraceItem {
  callId: string;
  toolId: string;
  arguments: Record<string, unknown>;
  status: ToolTraceStatus;
  stageId?: string;
  step?: number;
  durationMs?: number;
  invocationId?: string;
  approvalId?: string;
  errorCode?: string;
  message?: string;
  resultPreview?: string;
}

export interface ThinkingBlockTrace {
  blockId: string;
  stageId?: string;
  step: number;
  text: string;
}

export type LiveStatusPhase = 'planning' | 'thinking' | 'tool_execution' | 'verifying' | 'synthesizing';

export interface GenerationLiveStatus {
  phase: LiveStatusPhase;
  label: string;
  stageId?: string;
  step?: number;
}

export interface MessageExecutionTrace {
  version: 1;
  routing: RoutingDecisionTrace;
  context: ContextThreadingTrace;
  plan: ExecutionPlanTrace;
  thinking: ThinkingBlockTrace[];
  toolCalls: ToolExecutionTraceItem[];
  totalSteps: number;
  totalDurationMs?: number;
  verifiedMutations: number;
  guardInterventions: number;
}

export const TRACE_MAX_THINKING_BLOCKS = 16;
export const TRACE_MAX_THINKING_BLOCK_CHARS = 4_000;
export const TRACE_MAX_RESULT_PREVIEW_CHARS = 400;
export const TRACE_MAX_ARG_STRING_CHARS = 500;
export const TRACE_MAX_ARGS_JSON_CHARS = 1_500;
export const TRACE_MAX_TOOL_CALLS = 64;

const REDACTED_KEYS = /^(password|token|secret|apiKey|api_key|authorization|cookie|accessToken|refreshToken)$/i;

function truncateString(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

function sanitizeJsonValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return truncateString(value, TRACE_MAX_ARG_STRING_CHARS);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 4) return '[…]';
  if (Array.isArray(value)) {
    return value.slice(0, 12).map((item) => sanitizeJsonValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (count >= 20) break;
      out[k] = REDACTED_KEYS.test(k) ? '[REDACTED]' : sanitizeJsonValue(v, depth + 1);
      count++;
    }
    return out;
  }
  return String(value);
}

function sanitizeArguments(args: Record<string, unknown>): Record<string, unknown> {
  const sanitized = sanitizeJsonValue(args) as Record<string, unknown>;
  try {
    const serialized = JSON.stringify(sanitized);
    if (serialized.length <= TRACE_MAX_ARGS_JSON_CHARS) return sanitized;
    return { _truncated: truncateString(serialized, TRACE_MAX_ARGS_JSON_CHARS) };
  } catch {
    return { _truncated: '[unserializable]' };
  }
}

export function formatResultPreview(result: unknown): string {
  if (result === null || result === undefined) return 'null';
  try {
    const sanitized = sanitizeJsonValue(result);
    const json = JSON.stringify(sanitized);
    return truncateString(json, TRACE_MAX_RESULT_PREVIEW_CHARS);
  } catch {
    return '[unserializable]';
  }
}

export function sanitizeTraceForPersistence(trace: MessageExecutionTrace): MessageExecutionTrace {
  return {
    version: 1,
    routing: {
      ...trace.routing,
      candidates: trace.routing.candidates.slice(0, 8),
      offeredTools: trace.routing.offeredTools.slice(0, 64),
      ...(trace.routing.semanticToolCandidates && {
        semanticToolCandidates: trace.routing.semanticToolCandidates.slice(0, 16),
      }),
      ...(trace.routing.unlockedTools && {
        unlockedTools: [...new Set(trace.routing.unlockedTools)].slice(0, 32),
      }),
    },
    context: { ...trace.context },
    plan: {
      ...trace.plan,
      stages: trace.plan.stages.slice(0, 16).map((stage) => ({
        ...stage,
        objective: truncateString(stage.objective, 300),
        ...(stage.summary !== undefined && { summary: truncateString(stage.summary, 400) }),
        ...(stage.error !== undefined && { error: truncateString(stage.error, 400) }),
      })),
    },
    thinking: trace.thinking
      .filter((block) => block.text.trim().length > 0)
      .slice(-TRACE_MAX_THINKING_BLOCKS)
      .map((block) => ({
        ...block,
        text: truncateString(block.text.trim(), TRACE_MAX_THINKING_BLOCK_CHARS),
      })),
    toolCalls: trace.toolCalls.slice(0, TRACE_MAX_TOOL_CALLS).map((call) => ({
      ...call,
      arguments: sanitizeArguments(call.arguments),
      ...(call.message !== undefined && { message: truncateString(call.message, 400) }),
      ...(call.resultPreview !== undefined && {
        resultPreview: truncateString(call.resultPreview, TRACE_MAX_RESULT_PREVIEW_CHARS),
      }),
    })),
    totalSteps: trace.totalSteps,
    ...(trace.totalDurationMs !== undefined && { totalDurationMs: Math.max(0, Math.round(trace.totalDurationMs)) }),
    verifiedMutations: trace.verifiedMutations,
    guardInterventions: trace.guardInterventions,
  };
}
