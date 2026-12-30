/**
 * Mirrors apps/api chat DTOs and the SSE contract of POST /conversations/:id/messages and
 * GET /conversations/:id/generation/stream (ADR-0025: generation runs server-side).
 */

import type { CursorPage } from './pagination.interface';

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';
export type ProviderLocality = 'local' | 'cloud';
export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'other';
/** One-way: standard -> sensitive (sensitive conversations never reach cloud providers). */
export type ConversationSensitivity = 'standard' | 'sensitive';

export const MESSAGE_MAX_CHARS = 8_000;
export const CONVERSATION_TITLE_MAX_LENGTH = 200;

/**
 * Persisted message state (ADR-0025). User messages are always `complete`; assistant replies go
 * pending → streaming → complete | error | cancelled.
 */
export type MessageStatus = 'pending' | 'streaming' | 'complete' | 'error' | 'cancelled';
/** Status of a generation still running server-side. */
export type ActiveGenerationStatus = 'pending' | 'streaming';

/** `errorCode` of a reply interrupted by an API restart. */
export const INTERRUPTED_ERROR_CODE = 'interrupted';
/** `error.code` of the stream (and `errorCode` of the message) after POST …/generation/cancel. */
export const CANCELLED_ERROR_CODE = 'cancelled';

export interface ChatMessage {
  id: string;
  role: MessageRole;
  /** For pending/streaming replies: the text generated so far. */
  content: string;
  status: MessageStatus;
  /** error/cancelled: LlmError code, `interrupted` (API restart) or `cancelled`. */
  errorCode: string | null;
  errorMessage: string | null;
  provider: string | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** Structured execution trace persisted for assistant messages (routing, plan, thinking, tools). */
  trace?: MessageExecutionTrace | null;
  createdAt: string;
}

export type RoutingMode = 'explicit' | 'auto' | 'continuation' | 'fallback';

export interface RoutingCandidateTrace {
  agentId: string;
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
  requested: string;
  selectedAgentId: string;
  selectedAgentName: string;
  mode: RoutingMode;
  reason: string;
  candidates: RoutingCandidateTrace[];
  composedAgents?: { id: string; name: string }[];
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
  sensitivity: ConversationSensitivity;
}

export type PlanStrategy = 'direct' | 'staged_batch' | 'staged_multi_objective';
export type PlanStageStatus = 'pending' | 'running' | 'completed' | 'failed' | 'awaiting_approval' | 'skipped';

export interface ExecutionPlanStage {
  id: string;
  index: number;
  title: string;
  objective: string;
  agentId: string;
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

/** Reply being generated server-side right now (resume with GET …/generation/stream). */
export interface ActiveGeneration {
  /** null while waiting for a provider slot (nothing stored yet). */
  messageId: string | null;
  status: ActiveGenerationStatus;
}

export interface Conversation {
  id: string;
  title: string;
  sensitivity: ConversationSensitivity;
  summary: string | null;
  summaryUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  activeGeneration: ActiveGeneration | null;
}

/** Row of GET /conversations. */
export interface ConversationListEntry extends Conversation {
  /** Status of the latest assistant message (null = none yet). */
  lastAssistantStatus: MessageStatus | null;
}

export interface ConversationDetail extends Conversation {
  /** Last 200 messages, oldest first. */
  messages: ChatMessage[];
}

export type ConversationPage = CursorPage<ConversationListEntry>;

/** POST …/generation/cancel (200). 204 = nothing active. */
export interface GenerationCancelResult {
  messageId: string | null;
  status: MessageStatus;
}

export interface ListConversationsQuery {
  archived?: boolean;
  q?: string;
  /** 1..100, default 20. */
  limit?: number;
  cursor?: string;
}

export interface CreateConversationRequest {
  title?: string;
  sensitivity?: ConversationSensitivity;
}

export interface UpdateConversationRequest {
  title?: string;
  sensitivity?: ConversationSensitivity;
  archived?: boolean;
}

export interface AgentInfo {
  id: string;
  name: string;
  description: string;
  maxSteps: number;
  toolIds: string[];
}

export interface SendMessageRequest {
  content: string;
  provider?: string;
  model?: string;
  temperature?: number;
  agentId?: string;
  think?: boolean;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface ToolCallEventData {
  callId: string;
  toolId: string;
  arguments: Record<string, unknown>;
  stageId?: string;
  step?: number;
}

export interface ToolResultEventData {
  callId: string;
  toolId: string;
  status: 'succeeded' | 'pending_approval' | 'failed';
  stageId?: string;
  durationMs?: number;
  invocationId?: string;
  approvalId?: string;
  expiresAt?: string;
  errorCode?: string;
  message?: string;
  resultPreview?: string;
}

export interface ThinkingEventData {
  blockId: string;
  stageId?: string;
  step: number;
  text: string;
}

export interface StageUpdateEventData {
  stageId: string;
  status: PlanStageStatus;
  summary?: string;
  error?: string;
  durationMs?: number;
}

export interface StreamStartEventData {
  provider: string;
  model: string;
  locality: ProviderLocality;
  /** Assistant message being generated (additive field, ADR-0025). */
  messageId?: string;
  agentId?: string;
  agentName?: string;
  routing?: RoutingDecisionTrace;
  context?: ContextThreadingTrace;
  plan?: ExecutionPlanTrace;
}

/**
 * Event name -> payload, in emission order: user_message, start, (thinking|status|stage_update|delta|tool_call|tool_result)*, done | error.
 * Shared by POST …/messages and GET …/generation/stream (whose replay merges consecutive deltas).
 */
export interface ChatStreamEvents {
  user_message: ChatMessage;
  start: StreamStartEventData;
  thinking: ThinkingEventData;
  status: GenerationLiveStatus;
  stage_update: StageUpdateEventData;
  delta: { text: string };
  tool_call: ToolCallEventData;
  tool_result: ToolResultEventData;
  done: { messageId: string; usage: TokenUsage; finishReason: FinishReason; trace?: MessageExecutionTrace };
  error: { code: string; message: string; retryable: boolean };
}
