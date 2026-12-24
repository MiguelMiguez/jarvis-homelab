import { BadRequestException, ConflictException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AiService, type AiStreamEvent } from '../ai/ai.service.js';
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
import { ProfileService } from '../profile/profile.service.js';
import { ToolError } from '../tools/tool-error.js';
import { ToolRegistry } from '../tools/tool-registry.js';
import { ToolsService } from '../tools/tools.service.js';
import { AssistantMessageWriter } from './assistant-message.writer.js';
import { HISTORY_MAX_MESSAGES, buildContext, titleFrom } from './chat-context.js';
import { INTERRUPTED_CODE, INTERRUPTED_MESSAGE } from './chat-generation-recovery.service.js';
import { ChatGenerationRegistry } from './chat-generation.registry.js';
import type { ChatGeneration, ErrorStreamEvent, ReplyEvent, TerminalEvent } from './chat-generation.js';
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
const PLACEHOLDER_TITLE = '';
/** Maximum LLM ↔ tool round-trips per user message. */
export const MAX_AGENT_STEPS = 5;
/** Max characters of one tool result fed back to the model (several must fit a ~16k-token context). */
export const MAX_TOOL_MESSAGE_CHARS = 8_000;
export const TOOL_MESSAGE_TRUNCATION_MARKER = '…[truncado]';
/** How long POST …/generation/cancel waits for the generation to stop and be persisted. */
export const CANCEL_WAIT_MS = 3_000;
export const CONVERSATION_ARCHIVED = 'conversation_archived';
const CANCELLED_MESSAGE = 'Generation cancelled';

/** Bounds a tool message for the model context (the full result stays in ToolInvocation). */
export function capToolContent(content: string): string {
  if (content.length <= MAX_TOOL_MESSAGE_CHARS) return content;
  return content.slice(0, MAX_TOOL_MESSAGE_CHARS - TOOL_MESSAGE_TRUNCATION_MARKER.length) + TOOL_MESSAGE_TRUNCATION_MARKER;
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

interface AgentContext {
  user: AuthenticatedUser;
  conversationId: string;
  sensitivity: Conversation['sensitivity'];
  dto: SendMessageDto;
  provider: string;
  model: string;
  /** Locality of the provider chosen for this reply (pinned: it never changes mid-flight). */
  locality: ProviderLocality;
  workingMessages: ChatMessage[];
  toolSpecs: LlmToolSpec[];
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
    const rows = await this.prisma.conversation.findMany({
      where: { userId: user.id, archivedAt: query.archived ? { not: null } : null },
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
  async startReply(user: AuthenticatedUser, conversationId: string, dto: SendMessageDto): Promise<ChatGeneration> {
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

      const [history, personalContext] = await Promise.all([
        this.prisma.message.findMany({
          // Only finished turns: failed, cancelled or interrupted replies are shown but not fed back.
          where: { conversationId, status: 'complete' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: HISTORY_MAX_MESSAGES,
          select: { role: true, content: true },
        }),
        isLocal ? this.profile.getPromptContext(user) : Promise.resolve(undefined),
      ]);

      // Personal tools (explicit `personal` flag) are local-only, like the personal context.
      const offeredTools = selectedProvider?.capabilities.tools
        ? this.registry.availableTo(user.role).filter((t) => isLocal || !t.personal)
        : [];
      const toolSpecs: LlmToolSpec[] = offeredTools.map((t) => ({
        name: t.id,
        description: t.description,
        parameters: t.parameters,
      }));

      const workingMessages: ChatMessage[] = buildContext(history.reverse(), dto.content, personalContext, {
        hasTools: offeredTools.length > 0,
        hasPersonalTools: offeredTools.some((t) => t.personal === true),
      });

      activeStream = this.ai.streamChat({
        userId: user.id,
        conversationId,
        // The resolved provider (a Gaming Mode reroute keeps the context built above consistent).
        providerId: selectedProvider?.id ?? dto.provider,
        // A model name chosen for the local provider means nothing to the cloud one.
        model: route.kind === 'provider' && route.rerouted ? undefined : dto.model,
        temperature: dto.temperature,
        messages: workingMessages,
        tools: toolSpecs.length > 0 ? toolSpecs : undefined,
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

      generation.accept(toMessageDto(userMessage), { provider, model, locality, messageId: assistantMessage.id });
      const writer = new AssistantMessageWriter(this.prisma, assistantMessage.id, this.logger);
      void this.runGeneration(generation, writer, {
        user,
        conversationId,
        sensitivity: conversation.sensitivity,
        dto,
        provider,
        model,
        locality,
        workingMessages,
        toolSpecs,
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
      const finishReason = await this.runAgentLoop(ctx, (event) => {
        if (event.event === 'delta') writer.append(event.data.text);
        else writer.checkpoint();
        generation.emit(event);
      });
      await writer.finalize({ status: 'complete', usage: ctx.usage });
      await this.prisma.conversation.update({
        where: { id: ctx.conversationId },
        data: { updatedAt: new Date() },
      });
      terminal = { event: 'done', data: { messageId: writer.messageId, usage: ctx.usage, finishReason } };
    } catch (error) {
      const failure = this.errorEvent(error, ctx.signal);
      terminal = failure;
      if (!(error instanceof LlmError) && !ctx.signal.aborted) {
        this.logger.error(`Chat generation failed (${writer.messageId}): ${(error as Error).message}`);
      }
      try {
        await writer.finalize({
          status: failure.data.code === 'cancelled' ? 'cancelled' : 'error',
          usage: ctx.usage,
          errorCode: failure.data.code,
          errorMessage: failure.data.message,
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

  /**
   * Executes the bounded LLM ↔ tool-calling loop, reporting deltas and tool events through
   * `emit`. Stops between steps/tools once cancelled. Always closes the provider stream.
   */
  private async runAgentLoop(ctx: AgentContext, emit: (event: ReplyEvent) => void): Promise<FinishReason> {
    let lastFinishReason: FinishReason = 'stop';

    try {
      for (let step = 0; step < MAX_AGENT_STEPS; step++) {
        throwIfAborted(ctx.signal);
        let stream = ctx.streamRef.current;
        if (!stream) {
          // On the final step, omit tools so the model must produce a final text answer.
          const allowTools = step < MAX_AGENT_STEPS - 1 && ctx.toolSpecs.length > 0;
          stream = this.ai.streamChat({
            userId: ctx.user.id,
            conversationId: ctx.conversationId,
            providerId: ctx.provider,
            model: ctx.model,
            temperature: ctx.dto.temperature,
            messages: ctx.workingMessages,
            tools: allowTools ? ctx.toolSpecs : undefined,
            sensitivity: ctx.sensitivity,
            signal: ctx.signal,
            // Same user message: only the first call (in startReply) counts against the user rate limit.
            continuation: true,
            // Same provider as the first call: a Gaming Mode change mid-loop holds, never reroutes.
            pinnedRoute: true,
          });
          ctx.streamRef.current = stream;
        }

        let stepText = '';
        const stepCalls: ToolCall[] = [];

        for await (const event of stream) {
          if (event.type === 'start') continue;
          if (event.type === 'delta') {
            stepText += event.text;
            emit({ event: 'delta', data: { text: event.text } });
          } else if (event.type === 'tool_calls') {
            stepCalls.push(...event.calls);
          } else if (event.type === 'done') {
            ctx.usage.promptTokens += event.usage.promptTokens;
            ctx.usage.completionTokens += event.usage.completionTokens;
            lastFinishReason = event.finishReason;
          }
        }
        ctx.streamRef.current = undefined;

        if (stepCalls.length === 0 || step === MAX_AGENT_STEPS - 1) return lastFinishReason;

        // Record the model's tool calls and execute each through ToolsService (validated + audited).
        ctx.workingMessages.push({ role: 'assistant', content: stepText, toolCalls: stepCalls });

        for (const call of stepCalls) {
          throwIfAborted(ctx.signal);
          emit({ event: 'tool_call', data: { callId: call.id, toolId: call.name, arguments: call.arguments } });
          try {
            const outcome = await this.tools.invoke({
              toolId: call.name,
              rawArguments: call.arguments,
              user: ctx.user,
              source: 'llm',
              conversationId: ctx.conversationId,
              providerLocality: ctx.locality,
            });
            if (outcome.status === 'succeeded') {
              emit({
                event: 'tool_result',
                data: { callId: call.id, toolId: call.name, status: 'succeeded', invocationId: outcome.invocationId },
              });
              ctx.workingMessages.push({
                role: 'tool',
                toolCallId: call.id,
                name: call.name,
                content: capToolContent(JSON.stringify(outcome.result ?? null)),
              });
            } else {
              emit({
                event: 'tool_result',
                data: {
                  callId: call.id,
                  toolId: call.name,
                  status: 'pending_approval',
                  invocationId: outcome.invocationId,
                  approvalId: outcome.approvalId,
                  expiresAt: outcome.expiresAt,
                },
              });
              ctx.workingMessages.push({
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
            const errorCode = error instanceof ToolError ? error.code : 'execution_failed';
            const message = error instanceof ToolError ? error.message : 'Tool execution failed';
            emit({
              event: 'tool_result',
              data: { callId: call.id, toolId: call.name, status: 'failed', errorCode, message },
            });
            ctx.workingMessages.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: JSON.stringify({ error: errorCode, message }),
            });
          }
        }
      }
      return lastFinishReason;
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
