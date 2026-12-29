import { BadRequestException, ConflictException, HttpStatus, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AgentRegistry } from '../agents/agent-registry.js';
import type { AgentProfile } from '../agents/agent.types.js';
import { AuditService } from '../audit/audit.service.js';
import { AiService, GAMING_HOLD_PROVIDER, type AiStreamEvent } from '../ai/ai.service.js';
import { LlmError, toLlmError } from '../ai/llm-error.js';
import type {
  ChatMessage,
  FinishReason,
  LlmToolSpec,
  ProviderLocality,
  TokenUsage,
  ToolCall,
} from '../ai/llm.types.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Conversation, Message } from '../generated/prisma/client.js';
import { ProfileService, type PersonalPromptContext } from '../profile/profile.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { ToolError } from '../tools/tool-error.js';
import { ToolRegistry } from '../tools/tool-registry.js';
import { ToolsService } from '../tools/tools.service.js';
import { AssistantMessageWriter } from './assistant-message.writer.js';
import { HISTORY_MAX_MESSAGES, buildContextWithStats, titleFrom } from './chat-context.js';
import { INTERRUPTED_CODE, INTERRUPTED_MESSAGE } from './chat-generation-recovery.service.js';
import { ChatGenerationRegistry } from './chat-generation.registry.js';
import type { ChatGeneration, ErrorStreamEvent, ReplyEvent, TerminalEvent } from './chat-generation.js';
import {
  formatResultPreview,
  sanitizeTraceForPersistence,
  type ContextThreadingTrace,
  type ExecutionPlanTrace,
  type MessageExecutionTrace,
  type PlanStageStatus,
  type RoutingDecisionTrace,
  type ToolExecutionTraceItem,
} from './chat-trace.types.js';
import { buildExecutionPlan, type StageExecutionSpec } from './execution-planner.js';
import { claimsUnverifiedMutation, hasMutationIntent } from './mutation-guard.js';
import type {
  ConversationDetailDto,
  ConversationDto,
  ConversationListItemDto,
  ConversationPageDto,
  CreateConversationDto,
  GenerationCancelResultDto,
  ListConversationsQueryDto,
  MessageDto,
  SendMessageDto,
  UpdateConversationDto,
} from './dto/chat.dto.js';

export type { ReplyEvent } from './chat-generation.js';

const DETAIL_MAX_MESSAGES = 200;
const SUMMARIZE_MAX_MESSAGES = 60;
const SUMMARIZE_MAX_INPUT_CHARS = 18_000;
const SUMMARY_MAX_CHARS = 4_000;
const PLACEHOLDER_TITLE = '';
/** Maximum LLM ↔ tool round-trips per user message. */
export const MAX_AGENT_STEPS = 5;
/** Max characters of one tool result fed back to the model (several must fit a ~16k-token context). */
export const MAX_TOOL_MESSAGE_CHARS = 5_000;
export const TOOL_MESSAGE_TRUNCATION_MARKER = '…[truncado]';
/** How long POST …/generation/cancel waits for the generation to stop and be persisted. */
export const CANCEL_WAIT_MS = 3_000;
export const CONVERSATION_ARCHIVED = 'conversation_archived';
/** Older user turns must not bleed their specialist agent into unrelated follow-up tasks. */
export const RECENT_AGENT_CONTINUITY_MS = 10 * 60_000;
const CANCELLED_MESSAGE = 'Generation cancelled';

export interface StartReplyOptions {
  /** Only load history messages created at or after this timestamp (also skips conversation summary). */
  historySince?: Date;
  /** Cap history messages sent to the model; 0 starts a completely clean context without summary. */
  maxHistoryMessages?: number;
  /** Hands-free voice turn: enables voice prompt rules and stricter mutation verification. */
  voiceMode?: boolean;
}

/** Bounds a tool message for the model context (the full result stays in ToolInvocation). */
export function capToolContent(content: string): string {
  if (content.length <= MAX_TOOL_MESSAGE_CHARS) return content;
  return content.slice(0, MAX_TOOL_MESSAGE_CHARS - TOOL_MESSAGE_TRUNCATION_MARKER.length) + TOOL_MESSAGE_TRUNCATION_MARKER;
}

const INTEGRATION_LABELS: readonly { prefix: string; label: string }[] = [
  { prefix: 'notion.', label: 'Notion (falta NOTION_TOKEN)' },
  { prefix: 'github.', label: 'GitHub (falta GITHUB_TOKEN)' },
  { prefix: 'spotify.', label: 'Spotify (faltan credenciales OAuth2)' },
  { prefix: 'drive.', label: 'Google Drive (faltan credenciales OAuth2)' },
  { prefix: 'git.', label: 'Repositorios Git locales (falta GIT_REPOS_ROOT)' },
];

function collectUnconfiguredIntegrations(unavailableTools: readonly { id: string }[]): string[] {
  const labels = new Set<string>();
  for (const tool of unavailableTools) {
    for (const entry of INTEGRATION_LABELS) {
      if (tool.id.startsWith(entry.prefix)) labels.add(entry.label);
    }
  }
  return [...labels];
}

/** pending/streaming rows that no live generation owns were orphaned by a restart: report them as error. */
function isOrphaned(message: Pick<Message, 'id' | 'status'>, live: ChatGeneration | undefined): boolean {
  if (message.status !== 'pending' && message.status !== 'streaming') return false;
  // messageId null = the generation is between storing its rows and accept(): the row is its own.
  return !live || (live.messageId !== null && live.messageId !== message.id);
}

export function toConversationDto(c: Conversation, live?: ChatGeneration): ConversationDto {
  return {
    id: c.id,
    title: c.title,
    sensitivity: c.sensitivity,
    summary: c.summary ?? null,
    summaryUpdatedAt: c.summaryUpdatedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    archivedAt: c.archivedAt?.toISOString() ?? null,
    activeGeneration: live ? { messageId: live.messageId, status: live.status } : null,
  };
}

/**
 * Maps a stored message. The live generation (if any) supplies the freshest text and status of its
 * own row (the database copy is throttled); orphaned in-progress rows read as interrupted.
 */
export function toMessageDto(m: Message, live?: ChatGeneration): MessageDto {
  const rawTrace = (m as { trace?: unknown }).trace;
  const dto: MessageDto = {
    id: m.id,
    role: m.role,
    content: m.content,
    status: m.status,
    errorCode: m.errorCode,
    errorMessage: m.errorMessage,
    provider: m.provider,
    model: m.model,
    promptTokens: m.promptTokens,
    completionTokens: m.completionTokens,
    trace: (rawTrace as MessageExecutionTrace | null | undefined) ?? null,
    createdAt: m.createdAt.toISOString(),
  };
  if (isOrphaned(m, live)) {
    return { ...dto, status: 'error', errorCode: INTERRUPTED_CODE, errorMessage: INTERRUPTED_MESSAGE };
  }
  if (live && live.messageId === m.id && !live.finished) {
    return { ...dto, status: live.status, content: live.content };
  }
  return dto;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new LlmError('cancelled', CANCELLED_MESSAGE);
}

const MAX_GUARD_RETRIES = 2;

function extractResultLabel(toolId: string, result: unknown): string {
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const rec = result as Record<string, unknown>;
    const candidate = rec.name ?? rec.title ?? rec.id ?? rec.memoryId;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim().slice(0, 100);
    }
    if (rec.deleted === true) return 'eliminado';
  }
  return toolId;
}

function buildHonestBatchSummary(
  stages: {
    title: string;
    status: PlanStageStatus;
    succeeded: ToolExecutionTraceItem[];
    pendingApproval: ToolExecutionTraceItem[];
    failed: ToolExecutionTraceItem[];
  }[],
): string {
  const lines: string[] = [];
  const allSucceeded = stages.flatMap((s) => s.succeeded);
  const allPending = stages.flatMap((s) => s.pendingApproval);
  const allFailed = stages.flatMap((s) => s.failed);

  if (allSucceeded.length > 0) {
    lines.push(`Acciones ejecutadas y verificadas (${allSucceeded.length}):`);
    for (const item of allSucceeded) {
      const label =
        typeof item.arguments.name === 'string'
          ? item.arguments.name
          : typeof item.arguments.title === 'string'
            ? item.arguments.title
            : typeof item.arguments.project === 'string' && typeof item.arguments.content === 'string'
              ? `${item.arguments.project}: ${item.arguments.content.slice(0, 60)}`
              : item.resultPreview ?? item.toolId;
      lines.push(`- ${label} (\`${item.toolId}\`)`);
    }
  }
  if (allPending.length > 0) {
    lines.push('');
    lines.push(`Pendientes de aprobación humana (${allPending.length}):`);
    for (const item of allPending) {
      lines.push(`- \`${item.toolId}\` (revisar en Aprobaciones)`);
    }
  }
  if (allFailed.length > 0) {
    lines.push('');
    lines.push(`Acciones que fallaron o no se ejecutaron (${allFailed.length}):`);
    for (const item of allFailed) {
      lines.push(`- \`${item.toolId}\`: ${item.message ?? item.errorCode ?? 'error'}`);
    }
  }
  if (lines.length === 0) {
    return 'No ejecuté ninguna herramienta de modificación en este turno, por lo que no se realizó ningún cambio real.';
  }
  return lines.join('\n').trim();
}

interface StageRunResult {
  text: string;
  finishReason: FinishReason;
  status: PlanStageStatus;
  succeededWrites: ToolExecutionTraceItem[];
  pendingApprovals: ToolExecutionTraceItem[];
  failedTools: ToolExecutionTraceItem[];
  readResultsSummary: string[];
  summary: string;
  error?: string;
}

interface ScopedTools {
  offeredTools: ReturnType<ToolRegistry['availableTo']>;
  toolSpecs: LlmToolSpec[];
  readToolIds: Set<string>;
  writeToolIds: Set<string>;
  unconfiguredIntegrations: string[];
}

function scopeTools(
  allRoleAndLocalityTools: ReturnType<ToolRegistry['availableTo']>,
  agent: AgentProfile | undefined,
  agents: AgentRegistry | undefined,
): ScopedTools {
  const agentScopedTools =
    agent && agents ? agents.filterTools(agent, allRoleAndLocalityTools) : allRoleAndLocalityTools;
  const offeredTools = agentScopedTools.filter((t) => t.isAvailable?.() !== false);
  const unavailableTools = agentScopedTools.filter((t) => t.isAvailable?.() === false);
  return {
    offeredTools,
    toolSpecs: offeredTools.map((t) => ({
      name: t.id,
      description: t.description,
      parameters: t.parameters,
    })),
    readToolIds: new Set(offeredTools.filter((t) => t.category === 'read').map((t) => t.id)),
    writeToolIds: new Set(offeredTools.filter((t) => t.category === 'write').map((t) => t.id)),
    unconfiguredIntegrations: collectUnconfiguredIntegrations(unavailableTools),
  };
}

interface AgentContext {
  user: AuthenticatedUser;
  conversationId: string;
  sensitivity: Conversation['sensitivity'];
  dto: SendMessageDto;
  provider: string;
  model: string;
  /** Locality of the provider chosen for this reply (pinned: it never changes mid-flight). */
  locality: ProviderLocality;
  historyChronological: { role: Message['role']; content: string; trace?: MessageExecutionTrace | null }[];
  personalContext?: PersonalPromptContext;
  conversationSummary: string | null;
  allRoleAndLocalityTools: ReturnType<ToolRegistry['availableTo']>;
  workingMessages: ChatMessage[];
  toolSpecs: LlmToolSpec[];
  readToolIds: Set<string>;
  writeToolIds: Set<string>;
  maxSteps: number;
  voiceMode: boolean;
  plan: ExecutionPlanTrace;
  stageSpecs: Map<string, StageExecutionSpec>;
  trace: MessageExecutionTrace;
  startedAtMs: number;
  streamRef: { current: AsyncGenerator<AiStreamEvent> | undefined };
  signal: AbortSignal;
  /** Accumulated over every step (also kept when the reply fails or is cancelled). */
  usage: TokenUsage;
}

/**
 * Conversations belong to one user: every query filters by owner and answers 404 otherwise
 * (no existence leak). Conversations are archived, not removed. Assistant replies are generated
 * by server-side jobs (ChatGenerationRegistry) independent of the HTTP connection (ADR-0025).
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly tools: ToolsService,
    private readonly registry: ToolRegistry,
    private readonly profile: ProfileService,
    private readonly generations: ChatGenerationRegistry,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly settings?: SettingsService,
    @Optional() private readonly agents?: AgentRegistry,
  ) {}

  async create(user: AuthenticatedUser, dto: CreateConversationDto): Promise<ConversationDto> {
    const conversation = await this.prisma.conversation.create({
      data: {
        userId: user.id,
        title: dto.title || PLACEHOLDER_TITLE,
        sensitivity: dto.sensitivity ?? 'standard',
      },
    });
    return toConversationDto(conversation);
  }

  async list(user: AuthenticatedUser, query: ListConversationsQueryDto): Promise<ConversationPageDto> {
    const limit = query.limit ?? 20;
    const search = query.q?.trim();
    const rows = await this.prisma.conversation.findMany({
      where: {
        userId: user.id,
        archivedAt: query.archived ? { not: null } : null,
        ...(search && {
          OR: [
            { title: { contains: search, mode: 'insensitive' } },
            { summary: { contains: search, mode: 'insensitive' } },
            { messages: { some: { status: 'complete', content: { contains: search, mode: 'insensitive' } } } },
          ],
        }),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor && { cursor: { id: query.cursor }, skip: 1 }),
      include: {
        messages: {
          where: { role: 'assistant' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { id: true, status: true },
        },
      },
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map(({ messages, ...conversation }): ConversationListItemDto => {
        const live = this.generations.get(conversation.id);
        const last = messages[0];
        return {
          ...toConversationDto(conversation, live),
          lastAssistantStatus: last ? (isOrphaned(last, live) ? 'error' : last.status) : null,
        };
      }),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async get(user: AuthenticatedUser, id: string): Promise<ConversationDetailDto> {
    const conversation = await this.findOwned(user, id);
    const messages = await this.prisma.message.findMany({
      where: { conversationId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: DETAIL_MAX_MESSAGES,
    });
    const live = this.generations.get(id);
    return {
      ...toConversationDto(conversation, live),
      messages: messages.reverse().map((m) => toMessageDto(m, live)),
    };
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateConversationDto): Promise<ConversationDto> {
    const conversation = await this.findOwned(user, id);
    if (conversation.sensitivity === 'sensitive' && dto.sensitivity === 'standard') {
      throw new BadRequestException('A sensitive conversation cannot be made standard again');
    }
    const updated = await this.prisma.conversation.update({
      where: { id },
      data: {
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.sensitivity !== undefined && { sensitivity: dto.sensitivity }),
        ...(dto.archived !== undefined && { archivedAt: dto.archived ? new Date() : null }),
      },
    });
    return toConversationDto(updated, this.generations.get(id));
  }

  /** The live generation of an own conversation, if any (404 for foreign/unknown conversations). */
  async findActiveGeneration(user: AuthenticatedUser, conversationId: string): Promise<ChatGeneration | undefined> {
    await this.findOwned(user, conversationId);
    const generation = this.generations.get(conversationId);
    return generation?.userId === user.id ? generation : undefined;
  }

  async summarize(user: AuthenticatedUser, conversationId: string): Promise<ConversationDto> {
    const conversation = await this.findOwned(user, conversationId);
    const messages = await this.prisma.message.findMany({
      where: { conversationId, status: 'complete', role: { in: ['user', 'assistant'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: SUMMARIZE_MAX_MESSAGES,
      select: { role: true, content: true },
    });
    if (messages.length < 2) {
      throw new BadRequestException('Conversation has too few messages to summarize');
    }

    const chronological = messages.reverse();
    let budget = SUMMARIZE_MAX_INPUT_CHARS;
    const transcriptLines: string[] = [];
    for (let i = chronological.length - 1; i >= 0; i--) {
      const msg = chronological[i]!;
      const line = `${msg.role === 'user' ? 'Usuario' : 'JARVIS'}: ${msg.content}`;
      if (line.length > budget && transcriptLines.length > 0) break;
      budget -= line.length;
      transcriptLines.unshift(line.length > SUMMARIZE_MAX_INPUT_CHARS ? line.slice(0, SUMMARIZE_MAX_INPUT_CHARS) : line);
    }

    const route = await this.ai.resolveRoute({ sensitivity: conversation.sensitivity });
    if (route.kind === 'hold') {
      throw new BadRequestException('Local model is paused (Gaming Mode active); try again later');
    }
    const isLocal = route.provider.locality === 'local';
    const summaryModelOverride = isLocal ? ((await this.settings?.getTaskModelOverride('summary')) ?? undefined) : undefined;

    const controller = new AbortController();
    const stream = this.ai.streamChat({
      userId: user.id,
      conversationId,
      providerId: route.provider.id,
      model: route.rerouted ? undefined : summaryModelOverride,
      temperature: 0.2,
      maxOutputTokens: 600,
      sensitivity: conversation.sensitivity,
      signal: controller.signal,
      pinnedRoute: true,
      messages: [
        {
          role: 'system',
          content:
            'Resumí de forma concisa y estructurada esta conversación en el idioma del usuario. Incluí: objetivo principal, hechos confirmados, decisiones tomadas y tareas pendientes. No inventes información.',
        },
        {
          role: 'user',
          content: `Conversación:\n\n${transcriptLines.join('\n\n')}`,
        },
      ],
    });

    let summaryText = '';
    let usedProvider = route.provider.id;
    let usedLocality = route.provider.locality;
    try {
      for await (const event of stream) {
        if (event.type === 'start') {
          usedProvider = event.provider;
          usedLocality = event.locality;
        } else if (event.type === 'delta') {
          summaryText += event.text;
        }
      }
    } finally {
      controller.abort();
    }

    if (usedProvider === GAMING_HOLD_PROVIDER) {
      throw new BadRequestException('Local model is paused (Gaming Mode active); try again later');
    }
    const summary = summaryText.trim().slice(0, SUMMARY_MAX_CHARS);
    if (!summary) {
      throw new BadRequestException('Model returned an empty summary');
    }

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { summary, summaryUpdatedAt: new Date() },
    });

    // Best-effort RAG indexing ONLY when the summary was produced by a local provider.
    if (usedLocality === 'local' && typeof this.profile.upsertKnowledgeDocument === 'function') {
      await this.profile
        .upsertKnowledgeDocument(
          user,
          {
            sourceType: 'conversation_summary',
            sourceKey: conversationId,
            title: updated.title || 'Resumen de conversación',
            content: summary,
          },
          'assistant',
        )
        .catch((err: unknown) => {
          this.logger.warn(`Failed to index conversation summary: ${err instanceof Error ? err.name : 'unknown'}`);
        });
    }

    await this.audit?.record({
      actor: { type: 'user', userId: user.id },
      action: 'chat.summarize',
      outcome: 'success',
      target: { type: 'conversation', id: conversationId },
      metadata: { messageCount: chronological.length, locality: usedLocality, provider: usedProvider },
    });

    return toConversationDto(updated, this.generations.get(conversationId));
  }

  /**
   * Explicit cancellation: aborts the provider call (frees the GPU slot) and waits up to
   * CANCEL_WAIT_MS for the partial reply to be stored as `cancelled`. null = nothing running.
   */
  async cancelGeneration(user: AuthenticatedUser, conversationId: string): Promise<GenerationCancelResultDto | null> {
    const generation = await this.findActiveGeneration(user, conversationId);
    if (!generation) return null;
    generation.cancel();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      generation.settled,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, CANCEL_WAIT_MS);
        timer.unref();
      }),
    ]);
    clearTimeout(timer);
    return { messageId: generation.messageId, status: generation.outcome };
  }

  /**
   * Starts an assistant reply as a server-side job and resolves once it is accepted. Everything
   * that can be refused (ownership, archived, busy conversation, per-user generation limit, rate
   * limit, sensitivity policy, budget, provider slot) fails here, before anything is stored, so the
   * caller can still answer with a plain HTTP error. Then the user message and an assistant row
   * (`pending`) are stored and the generation keeps running whatever happens to the connection.
   */
  async startReply(
    user: AuthenticatedUser,
    conversationId: string,
    dto: SendMessageDto,
    options?: StartReplyOptions,
  ): Promise<ChatGeneration> {
    const conversation = await this.findOwned(user, conversationId);
    if (conversation.archivedAt) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: CONVERSATION_ARCHIVED,
        message: 'Conversation is archived',
      });
    }
    const generation = this.generations.start(conversationId, user.id);
    const signal = generation.signal;

    let activeStream: AsyncGenerator<AiStreamEvent> | undefined;
    try {
      // Select provider upfront so personal context & personal tools are strictly local-only (ADR-0007).
      // Gaming Mode (ADR-0017) may hold the request or move it to cloud: decided here, once.
      const route = await this.ai.resolveRoute({
        providerId: dto.provider,
        sensitivity: conversation.sensitivity,
      });
      const selectedProvider = route.kind === 'provider' ? route.provider : undefined;
      const isLocal = selectedProvider?.locality === 'local';

      const maxHistory = options?.maxHistoryMessages ?? HISTORY_MAX_MESSAGES;
      const isolateHistory = options?.maxHistoryMessages === 0 || options?.historySince !== undefined;
      const historyPromise =
        maxHistory <= 0
          ? Promise.resolve([])
          : this.prisma.message.findMany({
              // Only finished turns: failed, cancelled or interrupted replies are shown but not fed back.
              where: {
                conversationId,
                status: 'complete',
                ...(options?.historySince && { createdAt: { gte: options.historySince } }),
              },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: maxHistory,
              select: { role: true, content: true, createdAt: true, trace: true },
            });

      const [history, personalContext] = await Promise.all([
        historyPromise,
        isLocal ? this.profile.getPromptContext(user, dto.content) : Promise.resolve(undefined),
      ]);

      // Resolve logical specialist agent (sequential, least-privilege tool scope + follow-up continuity).
      const continuityCutoffMs = Date.now() - RECENT_AGENT_CONTINUITY_MS;
      const recentUserMessages = history
        .filter((m) => {
          if (m.role !== 'user') return false;
          const created = (m as { createdAt?: Date }).createdAt;
          if (!created) return true;
          return created.getTime() >= continuityCutoffMs;
        })
        .slice(0, 3)
        .map((m) => m.content);

      const resolvedAgentWithTrace =
        this.agents && typeof this.agents.resolveWithTrace === 'function'
          ? this.agents.resolveWithTrace(dto.agentId, dto.content, recentUserMessages)
          : this.agents
            ? {
                profile: this.agents.resolve(dto.agentId, dto.content, recentUserMessages),
                trace: undefined,
              }
            : undefined;
      const activeAgent = resolvedAgentWithTrace?.profile;

      // Personal tools (explicit `personal` flag) are local-only, like the personal context.
      const allRoleAndLocalityTools = selectedProvider?.capabilities.tools
        ? this.registry.availableTo(user.role).filter((t) => isLocal || !t.personal)
        : [];
      const primaryScoped = scopeTools(allRoleAndLocalityTools, activeAgent, this.agents);
      const voiceMode = Boolean(options?.voiceMode);
      const historyChronological = [...history].reverse().map((m) => ({
        role: m.role,
        content: m.content,
        trace: ((m as { trace?: unknown }).trace as MessageExecutionTrace | null | undefined) ?? null,
      }));
      const effectiveSummary = isolateHistory ? null : conversation.summary;

      const fallbackAgentProfile: AgentProfile = activeAgent ?? {
        id: 'orchestrator',
        name: 'Asistente general',
        description: '',
        systemInstructions: '',
        allowedToolPrefixes: ['*'],
        maxSteps: MAX_AGENT_STEPS,
      };
      const { plan, stageSpecs } = buildExecutionPlan({
        userMessage: dto.content,
        requestedAgentId: dto.agentId,
        primaryAgent: fallbackAgentProfile,
        recentUserMessages,
        hasTools: primaryScoped.offeredTools.length > 0,
        voiceMode,
        agents: this.agents,
      });

      const firstStageSpec = stageSpecs.get('stage_1');
      const isStaged = plan.strategy !== 'direct' && firstStageSpec !== undefined;
      const initialAgent = isStaged ? firstStageSpec.agent : activeAgent;
      const initialScoped = isStaged
        ? scopeTools(allRoleAndLocalityTools, firstStageSpec.agent, this.agents)
        : primaryScoped;
      const initialUserPrompt = isStaged ? firstStageSpec.prompt : dto.content;

      const builtContext = buildContextWithStats(
        historyChronological,
        initialUserPrompt,
        personalContext,
        {
          hasTools: initialScoped.offeredTools.length > 0,
          hasPersonalTools: initialScoped.offeredTools.some((t) => t.personal === true),
          offeredToolIds: initialScoped.offeredTools.map((t) => t.id),
          ...(initialScoped.unconfiguredIntegrations.length > 0 && {
            unconfiguredIntegrations: initialScoped.unconfiguredIntegrations,
          }),
          ...(voiceMode && { voiceMode }),
        },
        effectiveSummary,
        initialAgent,
      );
      const workingMessages: ChatMessage[] = builtContext.messages;

      const agentModelOverride =
        !dto.model && isLocal && initialAgent?.taskModelKey
          ? ((await this.settings?.getTaskModelOverride(initialAgent.taskModelKey)) ?? undefined)
          : undefined;

      activeStream = this.ai.streamChat({
        userId: user.id,
        conversationId,
        // The resolved provider (a Gaming Mode reroute keeps the context built above consistent).
        providerId: selectedProvider?.id ?? dto.provider,
        // A model name chosen for the local provider means nothing to the cloud one.
        model: route.kind === 'provider' && route.rerouted ? undefined : (dto.model ?? agentModelOverride),
        temperature: dto.temperature,
        think: dto.think,
        messages: workingMessages,
        tools: initialScoped.toolSpecs.length > 0 ? initialScoped.toolSpecs : undefined,
        sensitivity: conversation.sensitivity,
        signal,
        // Decided once above (context and tools were built for it): never reroute mid-flight.
        pinnedRoute: true,
      });
      const first = await activeStream.next();
      if (first.done || first.value.type !== 'start') {
        throw new Error('AI stream did not start with a start event');
      }
      const { provider, model, locality } = first.value;

      const routingTrace: RoutingDecisionTrace = {
        requested: resolvedAgentWithTrace?.trace?.requested ?? dto.agentId ?? 'auto',
        selectedAgentId: resolvedAgentWithTrace?.trace?.selectedAgentId ?? fallbackAgentProfile.id,
        selectedAgentName: resolvedAgentWithTrace?.trace?.selectedAgentName ?? fallbackAgentProfile.name,
        mode: resolvedAgentWithTrace?.trace?.mode ?? (dto.agentId && dto.agentId !== 'auto' ? 'explicit' : 'auto'),
        reason: resolvedAgentWithTrace?.trace?.reason ?? 'Selección de agente.',
        candidates: resolvedAgentWithTrace?.trace?.candidates ?? [],
        ...(resolvedAgentWithTrace?.trace?.composedAgents && {
          composedAgents: resolvedAgentWithTrace.trace.composedAgents,
        }),
        offeredTools: primaryScoped.offeredTools.map((t) => t.id),
        ...(primaryScoped.unconfiguredIntegrations.length > 0 && {
          unconfiguredIntegrations: primaryScoped.unconfiguredIntegrations,
        }),
      };
      const contextTrace: ContextThreadingTrace = {
        ...builtContext.stats,
        locality,
        sensitivity: conversation.sensitivity,
      };
      const trace: MessageExecutionTrace = {
        version: 1,
        routing: routingTrace,
        context: contextTrace,
        plan,
        thinking: [],
        toolCalls: [],
        totalSteps: 0,
        verifiedMutations: 0,
        guardInterventions: 0,
      };

      // Explicit timestamps keep the assistant row strictly after the user message (ms precision).
      const now = Date.now();
      const { userMessage, assistantMessage } = await this.prisma.$transaction(async (tx) => {
        const userRow = await tx.message.create({
          data: { conversationId, role: 'user', content: dto.content, createdAt: new Date(now) },
        });
        const assistantRow = await tx.message.create({
          data: {
            conversationId,
            role: 'assistant',
            content: '',
            status: 'pending',
            provider,
            model,
            createdAt: new Date(now + 1),
          },
        });
        await tx.conversation.update({
          where: { id: conversationId },
          // Touch updatedAt; set the title from the first message if none was given.
          data: conversation.title === PLACEHOLDER_TITLE ? { title: titleFrom(dto.content) } : { title: conversation.title },
        });
        return { userMessage: userRow, assistantMessage: assistantRow };
      });

      const showAgentMeta = activeAgent && provider !== GAMING_HOLD_PROVIDER;
      generation.accept(toMessageDto(userMessage), {
        provider,
        model,
        locality,
        messageId: assistantMessage.id,
        ...(showAgentMeta ? { agentId: activeAgent.id, agentName: activeAgent.name } : {}),
        ...(provider !== GAMING_HOLD_PROVIDER ? { routing: routingTrace, context: contextTrace, plan } : {}),
      });
      const writer = new AssistantMessageWriter(this.prisma, assistantMessage.id, this.logger);
      void this.runGeneration(generation, writer, {
        user,
        conversationId,
        sensitivity: conversation.sensitivity,
        dto,
        provider,
        model,
        locality,
        historyChronological,
        personalContext,
        conversationSummary: effectiveSummary,
        allRoleAndLocalityTools,
        workingMessages,
        toolSpecs: initialScoped.toolSpecs,
        readToolIds: initialScoped.readToolIds,
        writeToolIds: initialScoped.writeToolIds,
        maxSteps: initialAgent?.maxSteps ?? MAX_AGENT_STEPS,
        voiceMode,
        plan,
        stageSpecs,
        trace,
        startedAtMs: performance.now(),
        streamRef: { current: activeStream },
        signal,
        usage: { promptTokens: 0, completionTokens: 0 },
      });
      return generation;
    } catch (error) {
      await activeStream?.return(undefined);
      // Nothing was stored; anyone attached to the stream learns why it ended.
      generation.finish(this.errorEvent(error, signal));
      throw error;
    }
  }

  /** Background job: runs the agent loop, persists progress and the outcome, then ends the generation. */
  private async runGeneration(
    generation: ChatGeneration,
    writer: AssistantMessageWriter,
    ctx: AgentContext,
  ): Promise<void> {
    let terminal: TerminalEvent;
    try {
      const finishReason = await this.runExecutionPlan(ctx, (event) => {
        if (event.event === 'delta') writer.append(event.data.text);
        else writer.checkpoint();
        generation.emit(event);
      });
      ctx.trace.totalDurationMs = Math.max(0, Math.round(performance.now() - ctx.startedAtMs));
      const finalTrace = ctx.provider === GAMING_HOLD_PROVIDER ? undefined : sanitizeTraceForPersistence(ctx.trace);
      await writer.finalize({ status: 'complete', usage: ctx.usage, ...(finalTrace && { trace: finalTrace }) });
      await this.prisma.conversation.update({
        where: { id: ctx.conversationId },
        data: { updatedAt: new Date() },
      });
      terminal = {
        event: 'done',
        data: { messageId: writer.messageId, usage: ctx.usage, finishReason, ...(finalTrace && { trace: finalTrace }) },
      };
    } catch (error) {
      const failure = this.errorEvent(error, ctx.signal);
      terminal = failure;
      ctx.trace.totalDurationMs = Math.max(0, Math.round(performance.now() - ctx.startedAtMs));
      const finalTrace = ctx.provider === GAMING_HOLD_PROVIDER ? undefined : sanitizeTraceForPersistence(ctx.trace);
      if (!(error instanceof LlmError) && !ctx.signal.aborted) {
        this.logger.error(`Chat generation failed (${writer.messageId}): ${(error as Error).message}`);
      }
      try {
        await writer.finalize({
          status: failure.data.code === 'cancelled' ? 'cancelled' : 'error',
          usage: ctx.usage,
          errorCode: failure.data.code,
          errorMessage: failure.data.message,
          ...(finalTrace && { trace: finalTrace }),
        });
      } catch (persistError) {
        // The row stays pending/streaming: it reads as interrupted and is fixed on next startup.
        this.logger.error(`Could not store the failed reply ${writer.messageId}: ${(persistError as Error).message}`);
      }
    }
    generation.finish(terminal);
  }

  private errorEvent(error: unknown, signal: AbortSignal): ErrorStreamEvent {
    const llmError = signal.aborted ? new LlmError('cancelled', CANCELLED_MESSAGE) : toLlmError(error);
    return { event: 'error', data: { code: llmError.code, message: llmError.message, retryable: llmError.retryable } };
  }

  /** Dispatches either the direct single-stage loop or a sequential multi-stage execution plan. */
  private async runExecutionPlan(ctx: AgentContext, emit: (event: ReplyEvent) => void): Promise<FinishReason> {
    if (ctx.plan.strategy === 'direct' || ctx.plan.stages.length <= 1) {
      const stage = ctx.plan.stages[0];
      const spec = stage ? ctx.stageSpecs.get(stage.id) : undefined;
      const stageStartedAt = performance.now();
      if (stage) {
        stage.status = 'running';
        emit({ event: 'stage_update', data: { stageId: stage.id, status: 'running' } });
      }
      const res = await this.runStageLoop(
        ctx,
        {
          stageId: stage?.id ?? 'stage_1',
          stageLabel: stage?.title ?? 'Ejecución directa',
          workingMessages: ctx.workingMessages,
          toolSpecs: ctx.toolSpecs,
          readToolIds: ctx.readToolIds,
          writeToolIds: ctx.writeToolIds,
          maxSteps: spec?.maxSteps ?? ctx.maxSteps,
          expectedMutations: spec?.expectedMutations ?? (hasMutationIntent(ctx.dto.content) ? 1 : 0),
          streamOutput: true,
        },
        emit,
      );
      if (stage) {
        const durationMs = Math.max(0, Math.round(performance.now() - stageStartedAt));
        stage.status = res.status;
        stage.durationMs = durationMs;
        stage.summary = res.summary;
        if (res.error) stage.error = res.error;
        emit({
          event: 'stage_update',
          data: {
            stageId: stage.id,
            status: res.status,
            summary: res.summary,
            ...(res.error && { error: res.error }),
            durationMs,
          },
        });
      }
      return res.finishReason;
    }

    // Staged execution: staged_batch or staged_multi_objective
    const stageOutcomes: {
      title: string;
      status: PlanStageStatus;
      succeeded: ToolExecutionTraceItem[];
      pendingApproval: ToolExecutionTraceItem[];
      failed: ToolExecutionTraceItem[];
      text: string;
      readResultsSummary: string[];
    }[] = [];
    const ledgerLines: string[] = [];
    let lastFinishReason: FinishReason = 'stop';

    try {
      for (let i = 0; i < ctx.plan.stages.length; i++) {
        throwIfAborted(ctx.signal);
        const stage = ctx.plan.stages[i]!;
        const spec = ctx.stageSpecs.get(stage.id)!;
        const stageStartedAt = performance.now();
        stage.status = 'running';
        emit({ event: 'stage_update', data: { stageId: stage.id, status: 'running' } });
        emit({
          event: 'status',
          data: {
            phase: 'planning',
            label: `Etapa ${i + 1}/${ctx.plan.stages.length}: ${stage.title}…`,
            stageId: stage.id,
          },
        });

        let stageMessages: ChatMessage[];
        let scoped: ScopedTools;
        if (i === 0) {
          stageMessages = ctx.workingMessages;
          scoped = {
            offeredTools: [],
            toolSpecs: ctx.toolSpecs,
            readToolIds: ctx.readToolIds,
            writeToolIds: ctx.writeToolIds,
            unconfiguredIntegrations: [],
          };
        } else {
          scoped = scopeTools(ctx.allRoleAndLocalityTools, spec.agent, this.agents);
          const stagePrompt =
            ledgerLines.length > 0
              ? `${spec.prompt}\n\n[Resultados ya verificados en etapas anteriores — NO los repitas ni los dupliques]:\n${ledgerLines.join('\n')}`
              : spec.prompt;
          stageMessages = buildContextWithStats(
            ctx.historyChronological,
            stagePrompt,
            ctx.personalContext,
            {
              hasTools: scoped.offeredTools.length > 0,
              hasPersonalTools: scoped.offeredTools.some((t) => t.personal === true),
              offeredToolIds: scoped.offeredTools.map((t) => t.id),
              ...(scoped.unconfiguredIntegrations.length > 0 && {
                unconfiguredIntegrations: scoped.unconfiguredIntegrations,
              }),
            },
            ctx.conversationSummary,
            spec.agent,
          ).messages;
        }

        const res = await this.runStageLoop(
          ctx,
          {
            stageId: stage.id,
            stageLabel: stage.title,
            workingMessages: stageMessages,
            toolSpecs: scoped.toolSpecs,
            readToolIds: scoped.readToolIds,
            writeToolIds: scoped.writeToolIds,
            maxSteps: spec.maxSteps,
            expectedMutations: spec.expectedMutations,
            streamOutput: false,
          },
          emit,
        );
        lastFinishReason = res.finishReason;

        const durationMs = Math.max(0, Math.round(performance.now() - stageStartedAt));
        stage.status = res.status;
        stage.durationMs = durationMs;
        stage.summary = res.summary;
        if (res.error) stage.error = res.error;
        emit({
          event: 'stage_update',
          data: {
            stageId: stage.id,
            status: res.status,
            summary: res.summary,
            ...(res.error && { error: res.error }),
            durationMs,
          },
        });

        stageOutcomes.push({
          title: stage.title,
          status: res.status,
          succeeded: res.succeededWrites,
          pendingApproval: res.pendingApprovals,
          failed: res.failedTools,
          text: res.text,
          readResultsSummary: res.readResultsSummary,
        });

        const stageLedgerParts: string[] = [];
        for (const s of res.succeededWrites) {
          stageLedgerParts.push(`✓ ${s.toolId} (${s.resultPreview ?? 'ok'})`);
        }
        for (const p of res.pendingApprovals) {
          stageLedgerParts.push(`⏳ ${p.toolId} (pendiente aprobación)`);
        }
        for (const f of res.failedTools) {
          stageLedgerParts.push(`✗ ${f.toolId} (${f.errorCode ?? 'error'})`);
        }
        for (const r of res.readResultsSummary.slice(0, 2)) {
          stageLedgerParts.push(`📄 ${r}`);
        }
        if (stageLedgerParts.length > 0) {
          ledgerLines.push(`- ${stage.title}: ${stageLedgerParts.join('; ')}`);
        } else if (res.summary) {
          ledgerLines.push(`- ${stage.title}: ${res.summary}`);
        }
      }

      emit({ event: 'status', data: { phase: 'synthesizing', label: 'Consolidando resultados verificados…' } });

      if (ctx.plan.strategy === 'staged_batch') {
        const finalText = buildHonestBatchSummary(stageOutcomes);
        emit({ event: 'delta', data: { text: finalText } });
        return lastFinishReason;
      }

      // Multi-objective synthesis grounded strictly in verified stage outcomes.
      const fallbackText = stageOutcomes
        .map((o) => {
          const body = o.text.trim() || buildHonestBatchSummary([o]);
          return `### ${o.title}\n${body}`;
        })
        .join('\n\n');

      const synthesisMessages: ChatMessage[] = [
        {
          role: 'system',
          content:
            'Sos JARVIS. Consolidá en español, de forma breve y clara, los resultados REALES obtenidos en cada etapa del plan. Prohibido inventar acciones no completadas, marcar como exitosas las fallidas/pendientes o agregar pasos que no ocurrieron.',
        },
        {
          role: 'user',
          content: [
            `Pedido original:\n${ctx.dto.content}`,
            '',
            'Resultados verificados por etapa:',
            ...stageOutcomes.map(
              (o) =>
                `- ${o.title} [${o.status}]:\n  Acciones verificadas: ${o.succeeded.length} | Pendientes L2: ${o.pendingApproval.length} | Fallidas: ${o.failed.length}\n  Salida real: ${o.text.trim() || o.readResultsSummary.join(' | ') || 'sin texto'}`,
            ),
          ].join('\n'),
        },
      ];

      let synthText = '';
      try {
        const synthStream = this.ai.streamChat({
          userId: ctx.user.id,
          conversationId: ctx.conversationId,
          providerId: ctx.provider,
          model: ctx.model,
          temperature: 0.2,
          think: false,
          messages: synthesisMessages,
          sensitivity: ctx.sensitivity,
          signal: ctx.signal,
          continuation: true,
          pinnedRoute: true,
        });
        ctx.streamRef.current = synthStream;
        for await (const event of synthStream) {
          if (event.type === 'delta') {
            synthText += event.text;
            emit({ event: 'delta', data: { text: event.text } });
          } else if (event.type === 'done') {
            ctx.usage.promptTokens += event.usage.promptTokens;
            ctx.usage.completionTokens += event.usage.completionTokens;
            lastFinishReason = event.finishReason;
          }
        }
        ctx.streamRef.current = undefined;
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        ctx.streamRef.current = undefined;
      }

      if (!synthText.trim()) {
        emit({ event: 'delta', data: { text: fallbackText } });
      }
      return lastFinishReason;
    } finally {
      const stream = ctx.streamRef.current;
      ctx.streamRef.current = undefined;
      await stream?.return(undefined);
    }
  }

  /**
   * Executes one bounded LLM ↔ tool-calling loop for a single stage, capturing thinking tokens,
   * live status updates, read-before-write barriers, empty-response recovery, and strict
   * singular/plural/batch anti-hallucination guards.
   */
  private async runStageLoop(
    ctx: AgentContext,
    stage: {
      stageId: string;
      stageLabel: string;
      workingMessages: ChatMessage[];
      toolSpecs: LlmToolSpec[];
      readToolIds: Set<string>;
      writeToolIds: Set<string>;
      maxSteps: number;
      expectedMutations: number;
      streamOutput: boolean;
    },
    emit: (event: ReplyEvent) => void,
  ): Promise<StageRunResult> {
    let lastFinishReason: FinishReason = 'stop';
    const succeededWrites: ToolExecutionTraceItem[] = [];
    const pendingApprovals: ToolExecutionTraceItem[] = [];
    const failedTools: ToolExecutionTraceItem[] = [];
    const readResultsSummary: string[] = [];
    let guardRetryCount = 0;
    let emptyRetryCount = 0;
    const mutationRequired = stage.expectedMutations > 0;
    const collectedTextParts: string[] = [];

    const buildStageSummary = (status: PlanStageStatus): string => {
      const parts: string[] = [];
      if (succeededWrites.length > 0) parts.push(`${succeededWrites.length} acción(es) ejecutada(s)`);
      if (pendingApprovals.length > 0) parts.push(`${pendingApprovals.length} pendiente(s) L2`);
      if (failedTools.length > 0) parts.push(`${failedTools.length} error(es)`);
      if (parts.length > 0) return parts.join(' · ');
      if (status === 'completed') return 'Completado sin modificaciones.';
      if (status === 'failed') return 'No se completaron las acciones esperadas.';
      return 'Listo.';
    };

    const resolveStageStatus = (): PlanStageStatus => {
      if (pendingApprovals.length > 0) return 'awaiting_approval';
      if (mutationRequired && succeededWrites.length === 0 && failedTools.length > 0) return 'failed';
      if (stage.expectedMutations > 0 && succeededWrites.length < stage.expectedMutations && failedTools.length > 0) {
        return 'failed';
      }
      if (failedTools.length > 0 && succeededWrites.length === 0 && readResultsSummary.length === 0) return 'failed';
      return 'completed';
    };

    const buildHonestFallback = (): string => {
      if (succeededWrites.length > 0 || pendingApprovals.length > 0 || failedTools.length > 0) {
        return buildHonestBatchSummary([
          {
            title: stage.stageLabel,
            status: resolveStageStatus(),
            succeeded: succeededWrites,
            pendingApproval: pendingApprovals,
            failed: failedTools,
          },
        ]);
      }
      return 'No ejecuté ninguna herramienta de modificación en este turno, por lo que no se realizó ningún cambio. Intentá reformular el pedido indicando exactamente qué acción necesitás.';
    };

    try {
      for (let step = 0; step < stage.maxSteps; step++) {
        throwIfAborted(ctx.signal);
        ctx.trace.totalSteps += 1;
        const allowTools = step < stage.maxSteps - 1 && stage.toolSpecs.length > 0;
        let stream = ctx.streamRef.current;
        if (!stream) {
          stream = this.ai.streamChat({
            userId: ctx.user.id,
            conversationId: ctx.conversationId,
            providerId: ctx.provider,
            model: ctx.model,
            temperature: ctx.dto.temperature,
            think: ctx.dto.think,
            messages: stage.workingMessages,
            tools: allowTools ? stage.toolSpecs : undefined,
            sensitivity: ctx.sensitivity,
            signal: ctx.signal,
            continuation: true,
            pinnedRoute: true,
          });
          ctx.streamRef.current = stream;
        }

        const expectedCount = Math.max(1, stage.expectedMutations);
        const bufferStepText =
          !stage.streamOutput ||
          (stage.writeToolIds.size > 0 &&
            succeededWrites.length < expectedCount &&
            pendingApprovals.length === 0 &&
            (ctx.voiceMode || mutationRequired || failedTools.length > 0));

        let stepText = '';
        let stepThinking = '';
        let emittedThinkingStatus = false;
        const stepCalls: ToolCall[] = [];
        const thinkBlockId = `${stage.stageId}_step_${step}`;

        for await (const event of stream) {
          if (event.type === 'start') continue;
          if (event.type === 'thinking') {
            if (!emittedThinkingStatus) {
              emittedThinkingStatus = true;
              emit({
                event: 'status',
                data: {
                  phase: 'thinking',
                  label: ctx.plan.strategy === 'direct' ? 'Pensando…' : `${stage.stageLabel} · pensando…`,
                  stageId: stage.stageId,
                  step: step + 1,
                },
              });
            }
            stepThinking += event.text;
            emit({
              event: 'thinking',
              data: { blockId: thinkBlockId, stageId: stage.stageId, step: step + 1, text: event.text },
            });
          } else if (event.type === 'delta') {
            stepText += event.text;
            if (!bufferStepText) {
              emit({ event: 'delta', data: { text: event.text } });
            }
          } else if (event.type === 'tool_calls') {
            stepCalls.push(...event.calls);
          } else if (event.type === 'done') {
            ctx.usage.promptTokens += event.usage.promptTokens;
            ctx.usage.completionTokens += event.usage.completionTokens;
            lastFinishReason = event.finishReason;
          }
        }
        ctx.streamRef.current = undefined;

        if (stepThinking.trim()) {
          ctx.trace.thinking.push({
            blockId: thinkBlockId,
            stageId: stage.stageId,
            step: step + 1,
            text: stepThinking,
          });
        }

        if (stepCalls.length === 0) {
          const isEmpty = stepText.trim().length === 0;
          if (isEmpty && emptyRetryCount === 0 && step < stage.maxSteps - 1 && stage.toolSpecs.length > 0) {
            emptyRetryCount += 1;
            ctx.trace.guardInterventions += 1;
            emit({
              event: 'status',
              data: {
                phase: 'verifying',
                label: 'Verificando respuesta vacía…',
                stageId: stage.stageId,
                step: step + 1,
              },
            });
            stage.workingMessages.push({
              role: 'user',
              content:
                mutationRequired && succeededWrites.length < stage.expectedMutations
                  ? `[Verificación del sistema] No devolviste texto ni llamadas a herramientas en este paso. Todavía faltan ejecutar ${stage.expectedMutations - succeededWrites.length} acción(es) real(es). Invocá las herramientas necesarias ahora (${[...stage.writeToolIds].join(', ')}).`
                  : '[Verificación del sistema] Tu respuesta estuvo vacía. Respondé brevemente basándote únicamente en los datos reales disponibles o invocá la herramienta necesaria.',
            });
            continue;
          }

          if (isEmpty) {
            const fallback =
              readResultsSummary.length > 0 && succeededWrites.length === 0
                ? readResultsSummary.join('\n')
                : buildHonestFallback();
            if (stage.streamOutput) emit({ event: 'delta', data: { text: fallback } });
            const status = resolveStageStatus();
            return {
              text: fallback,
              finishReason: lastFinishReason,
              status,
              succeededWrites,
              pendingApprovals,
              failedTools,
              readResultsSummary,
              summary: buildStageSummary(status),
            };
          }

          const hasUnverifiedZeroWrites =
            succeededWrites.length === 0 && pendingApprovals.length === 0 && claimsUnverifiedMutation(stepText);
          const hasIncompleteBatchClaim =
            stage.expectedMutations > 1 &&
            succeededWrites.length > 0 &&
            succeededWrites.length < stage.expectedMutations &&
            pendingApprovals.length === 0 &&
            claimsUnverifiedMutation(stepText);

          if (bufferStepText && (hasUnverifiedZeroWrites || hasIncompleteBatchClaim)) {
            if (guardRetryCount < MAX_GUARD_RETRIES && step < stage.maxSteps - 1 && stage.toolSpecs.length > 0) {
              guardRetryCount += 1;
              ctx.trace.guardInterventions += 1;
              this.logger.warn(
                `Intercepted unverified/incomplete mutation claim in conversation ${ctx.conversationId} (stage ${stage.stageId}); retry ${guardRetryCount}.`,
              );
              emit({
                event: 'status',
                data: {
                  phase: 'verifying',
                  label: 'Verificando acciones ejecutadas…',
                  stageId: stage.stageId,
                  step: step + 1,
                },
              });
              const writeList = [...stage.writeToolIds].join(', ');
              stage.workingMessages.push({ role: 'assistant', content: stepText });
              stage.workingMessages.push({
                role: 'user',
                content: hasIncompleteBatchClaim
                  ? `[Verificación del sistema] Solo se completaron ${succeededWrites.length} de ${stage.expectedMutations} acciones reales (${succeededWrites.map((s) => s.toolId).join(', ')}). Faltan ${stage.expectedMutations - succeededWrites.length}. Invocá ahora las herramientas restantes (${writeList}) con los datos faltantes, sin repetir lo ya ejecutado.`
                  : `[Verificación del sistema] Tu respuesta anterior afirmó haber ejecutado una acción, pero NO se completó ninguna herramienta de escritura real en este turno. Invocá ahora la herramienta real correspondiente (${writeList}) con argumentos válidos; si no podés realizar la acción o falta información, decilo con honestidad sin afirmar que se realizó.`,
              });
              continue;
            }
            const honestMessage = buildHonestFallback();
            if (stage.streamOutput) emit({ event: 'delta', data: { text: honestMessage } });
            const status = resolveStageStatus();
            return {
              text: honestMessage,
              finishReason: lastFinishReason,
              status,
              succeededWrites,
              pendingApprovals,
              failedTools,
              readResultsSummary,
              summary: buildStageSummary(status),
            };
          }

          if (bufferStepText && stepText) {
            collectedTextParts.push(stepText);
            if (stage.streamOutput) emit({ event: 'delta', data: { text: stepText } });
          } else if (stepText) {
            collectedTextParts.push(stepText);
          }
          const status = resolveStageStatus();
          return {
            text: collectedTextParts.join('\n').trim(),
            finishReason: lastFinishReason,
            status,
            succeededWrites,
            pendingApprovals,
            failedTools,
            readResultsSummary,
            summary: buildStageSummary(status),
          };
        }

        if (step === stage.maxSteps - 1) {
          if (bufferStepText && stepText && !claimsUnverifiedMutation(stepText)) {
            collectedTextParts.push(stepText);
            if (stage.streamOutput) emit({ event: 'delta', data: { text: stepText } });
          } else if (!stepText) {
            const fallback = buildHonestFallback();
            if (stage.streamOutput) emit({ event: 'delta', data: { text: fallback } });
            collectedTextParts.push(fallback);
          }
          const status = resolveStageStatus();
          return {
            text: collectedTextParts.join('\n').trim(),
            finishReason: lastFinishReason,
            status,
            succeededWrites,
            pendingApprovals,
            failedTools,
            readResultsSummary,
            summary: buildStageSummary(status),
          };
        }

        // Record the model's tool calls and execute each through ToolsService (validated + audited).
        stage.workingMessages.push({ role: 'assistant', content: stepText, toolCalls: stepCalls });

        const hasReadCall = stepCalls.some((c) => stage.readToolIds.has(c.name));
        for (const call of stepCalls) {
          throwIfAborted(ctx.signal);
          emit({
            event: 'status',
            data: {
              phase: 'tool_execution',
              label: `Ejecutando ${call.name}…`,
              stageId: stage.stageId,
              step: step + 1,
            },
          });
          emit({
            event: 'tool_call',
            data: {
              callId: call.id,
              toolId: call.name,
              arguments: call.arguments,
              stageId: stage.stageId,
              step: step + 1,
            },
          });
          if (hasReadCall && stage.writeToolIds.has(call.name)) {
            const message =
              'Esperá los resultados reales de las herramientas de lectura de este paso antes de invocar esta escritura en el paso siguiente (sin placeholders).';
            const traceItem: ToolExecutionTraceItem = {
              callId: call.id,
              toolId: call.name,
              arguments: call.arguments,
              status: 'failed',
              stageId: stage.stageId,
              step: step + 1,
              errorCode: 'deferred',
              message,
            };
            ctx.trace.toolCalls.push(traceItem);
            emit({
              event: 'tool_result',
              data: {
                callId: call.id,
                toolId: call.name,
                status: 'failed',
                stageId: stage.stageId,
                errorCode: 'deferred',
                message,
              },
            });
            stage.workingMessages.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: JSON.stringify({ deferred: true, message }),
            });
            continue;
          }
          const callStart = performance.now();
          try {
            const outcome = await this.tools.invoke({
              toolId: call.name,
              rawArguments: call.arguments,
              user: ctx.user,
              source: 'llm',
              conversationId: ctx.conversationId,
              providerLocality: ctx.locality,
            });
            const durationMs = Math.max(0, Math.round(performance.now() - callStart));
            if (outcome.status === 'succeeded') {
              const resultPreview = formatResultPreview(outcome.result ?? null);
              const traceItem: ToolExecutionTraceItem = {
                callId: call.id,
                toolId: call.name,
                arguments: call.arguments,
                status: 'succeeded',
                stageId: stage.stageId,
                step: step + 1,
                durationMs,
                invocationId: outcome.invocationId,
                resultPreview,
              };
              ctx.trace.toolCalls.push(traceItem);
              if (stage.writeToolIds.has(call.name)) {
                succeededWrites.push(traceItem);
                ctx.trace.verifiedMutations += 1;
              } else {
                readResultsSummary.push(`${extractResultLabel(call.name, outcome.result)}: ${resultPreview}`);
              }
              emit({
                event: 'tool_result',
                data: {
                  callId: call.id,
                  toolId: call.name,
                  status: 'succeeded',
                  stageId: stage.stageId,
                  durationMs,
                  invocationId: outcome.invocationId,
                  resultPreview,
                },
              });
              stage.workingMessages.push({
                role: 'tool',
                toolCallId: call.id,
                name: call.name,
                content: capToolContent(JSON.stringify(outcome.result ?? null)),
              });
            } else {
              const traceItem: ToolExecutionTraceItem = {
                callId: call.id,
                toolId: call.name,
                arguments: call.arguments,
                status: 'pending_approval',
                stageId: stage.stageId,
                step: step + 1,
                durationMs,
                invocationId: outcome.invocationId,
                approvalId: outcome.approvalId,
              };
              ctx.trace.toolCalls.push(traceItem);
              if (stage.writeToolIds.has(call.name)) {
                pendingApprovals.push(traceItem);
              }
              emit({
                event: 'tool_result',
                data: {
                  callId: call.id,
                  toolId: call.name,
                  status: 'pending_approval',
                  stageId: stage.stageId,
                  durationMs,
                  invocationId: outcome.invocationId,
                  approvalId: outcome.approvalId,
                  expiresAt: outcome.expiresAt,
                },
              });
              stage.workingMessages.push({
                role: 'tool',
                toolCallId: call.id,
                name: call.name,
                content: JSON.stringify({
                  status: 'pending_approval',
                  approvalId: outcome.approvalId,
                  expiresAt: outcome.expiresAt,
                  note: 'Esta acción requiere aprobación humana del administrador en la pantalla de Aprobaciones.',
                }),
              });
            }
          } catch (error) {
            const durationMs = Math.max(0, Math.round(performance.now() - callStart));
            const errorCode = error instanceof ToolError ? error.code : 'execution_failed';
            const baseMessage = error instanceof ToolError ? error.message : 'Tool execution failed';
            const details = error instanceof ToolError && error.details?.length ? error.details : undefined;
            const message = details ? `${baseMessage}: ${details.join('; ')}` : baseMessage;
            const traceItem: ToolExecutionTraceItem = {
              callId: call.id,
              toolId: call.name,
              arguments: call.arguments,
              status: 'failed',
              stageId: stage.stageId,
              step: step + 1,
              durationMs,
              errorCode,
              message,
            };
            ctx.trace.toolCalls.push(traceItem);
            failedTools.push(traceItem);
            emit({
              event: 'tool_result',
              data: {
                callId: call.id,
                toolId: call.name,
                status: 'failed',
                stageId: stage.stageId,
                durationMs,
                errorCode,
                message,
              },
            });
            stage.workingMessages.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: JSON.stringify({ error: errorCode, message: baseMessage, ...(details && { details }) }),
            });
          }
        }
      }
      const status = resolveStageStatus();
      return {
        text: collectedTextParts.join('\n').trim(),
        finishReason: lastFinishReason,
        status,
        succeededWrites,
        pendingApprovals,
        failedTools,
        readResultsSummary,
        summary: buildStageSummary(status),
      };
    } finally {
      const stream = ctx.streamRef.current;
      ctx.streamRef.current = undefined;
      await stream?.return(undefined);
    }
  }

  private async findOwned(user: AuthenticatedUser, id: string): Promise<Conversation> {
    const conversation = await this.prisma.conversation.findFirst({ where: { id, userId: user.id } });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }
}
