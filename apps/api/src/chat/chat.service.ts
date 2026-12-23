import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AiService, type AiStreamEvent } from '../ai/ai.service.js';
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
import { HISTORY_MAX_MESSAGES, buildContext, titleFrom } from './chat-context.js';
import type {
  ConversationDetailDto,
  ConversationDto,
  ConversationPageDto,
  CreateConversationDto,
  ListConversationsQueryDto,
  MessageDto,
  SendMessageDto,
  UpdateConversationDto,
} from './dto/chat.dto.js';

const DETAIL_MAX_MESSAGES = 200;
const PLACEHOLDER_TITLE = '';
/** Maximum LLM ↔ tool round-trips per user message. */
export const MAX_AGENT_STEPS = 5;
/** Max characters of one tool result fed back to the model (several must fit a ~16k-token context). */
export const MAX_TOOL_MESSAGE_CHARS = 8_000;
export const TOOL_MESSAGE_TRUNCATION_MARKER = '…[truncado]';

/** Bounds a tool message for the model context (the full result stays in ToolInvocation). */
export function capToolContent(content: string): string {
  if (content.length <= MAX_TOOL_MESSAGE_CHARS) return content;
  return content.slice(0, MAX_TOOL_MESSAGE_CHARS - TOOL_MESSAGE_TRUNCATION_MARKER.length) + TOOL_MESSAGE_TRUNCATION_MARKER;
}

export type ReplyEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool_call'; callId: string; toolId: string; arguments: Record<string, unknown> }
  | {
      type: 'tool_result';
      callId: string;
      toolId: string;
      status: 'succeeded' | 'pending_approval' | 'failed';
      invocationId?: string;
      approvalId?: string;
      expiresAt?: string;
      errorCode?: string;
      message?: string;
    }
  | { type: 'done'; messageId: string; usage: TokenUsage; finishReason: FinishReason };

export interface Reply {
  userMessage: MessageDto;
  start: { provider: string; model: string; locality: ProviderLocality };
  events: AsyncGenerator<ReplyEvent>;
  /**
   * Releases the conversation lock and stops the provider stream. Idempotent. Callers must invoke
   * it in a finally block: a generator that was never iterated does not run its own finally.
   */
  dispose(): Promise<void>;
}

export function toConversationDto(c: Conversation): ConversationDto {
  return {
    id: c.id,
    title: c.title,
    sensitivity: c.sensitivity,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    archivedAt: c.archivedAt?.toISOString() ?? null,
  };
}

export function toMessageDto(m: Message): MessageDto {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    provider: m.provider,
    model: m.model,
    promptTokens: m.promptTokens,
    completionTokens: m.completionTokens,
    createdAt: m.createdAt.toISOString(),
  };
}

/**
 * Conversations belong to one user: every query filters by owner and answers 404 otherwise
 * (no existence leak). Messages are never edited or deleted; conversations are archived, not removed.
 */
@Injectable()
export class ChatService {
  /** Conversations with a generation in progress (single API instance). */
  private readonly generating = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly tools: ToolsService,
    private readonly registry: ToolRegistry,
    private readonly profile: ProfileService,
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
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map(toConversationDto),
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
    return { ...toConversationDto(conversation), messages: messages.reverse().map(toMessageDto) };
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
    return toConversationDto(updated);
  }

  /**
   * Starts an assistant reply. Everything that can be refused (ownership, archived, busy, rate
   * limit, sensitivity policy, budget, provider slot) is checked before anything is stored, so
   * the caller can still answer with a plain HTTP error. The user message is persisted only once
   * the provider accepted the request.
   */
  async startReply(
    user: AuthenticatedUser,
    conversationId: string,
    dto: SendMessageDto,
    signal: AbortSignal,
  ): Promise<Reply> {
    const conversation = await this.findOwned(user, conversationId);
    if (conversation.archivedAt) throw new ConflictException('Conversation is archived');
    if (this.generating.has(conversationId)) {
      throw new ConflictException('A reply is already being generated in this conversation');
    }
    this.generating.add(conversationId);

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
          where: { conversationId },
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

      const userMessage = await this.prisma.$transaction(async (tx) => {
        const message = await tx.message.create({
          data: { conversationId, role: 'user', content: dto.content },
        });
        await tx.conversation.update({
          where: { id: conversationId },
          // Touch updatedAt; set the title from the first message if none was given.
          data: conversation.title === PLACEHOLDER_TITLE ? { title: titleFrom(dto.content) } : { title: conversation.title },
        });
        return message;
      });

      const { provider, model, locality } = first.value;
      const streamRef: { current: AsyncGenerator<AiStreamEvent> | undefined } = { current: activeStream };
      let disposed = false;
      const dispose = async () => {
        if (disposed) return;
        disposed = true;
        this.generating.delete(conversationId);
        await streamRef.current?.return(undefined);
        streamRef.current = undefined;
      };
      return {
        userMessage: toMessageDto(userMessage),
        start: { provider, model, locality },
        events: this.runAgentLoop({
          user,
          conversationId,
          sensitivity: conversation.sensitivity,
          dto,
          provider,
          model,
          locality,
          workingMessages,
          toolSpecs,
          streamRef,
          signal,
          dispose,
        }),
        dispose,
      };
    } catch (error) {
      this.generating.delete(conversationId);
      await activeStream?.return(undefined);
      throw error;
    }
  }

  /**
   * Executes the bounded LLM ↔ tool-calling loop, forwards deltas and tool events over SSE,
   * stores the final assistant message on completion, and always disposes.
   */
  private async *runAgentLoop(ctx: {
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
    dispose: () => Promise<void>;
  }): AsyncGenerator<ReplyEvent> {
    const totalUsage: TokenUsage = { promptTokens: 0, completionTokens: 0 };
    let accumulatedText = '';
    let lastFinishReason: FinishReason = 'stop';

    try {
      for (let step = 0; step < MAX_AGENT_STEPS; step++) {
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
            accumulatedText += event.text;
            yield event;
          } else if (event.type === 'tool_calls') {
            stepCalls.push(...event.calls);
          } else if (event.type === 'done') {
            totalUsage.promptTokens += event.usage.promptTokens;
            totalUsage.completionTokens += event.usage.completionTokens;
            lastFinishReason = event.finishReason;
          }
        }
        ctx.streamRef.current = undefined;

        if (stepCalls.length === 0 || step === MAX_AGENT_STEPS - 1) {
          const message = await this.prisma.message.create({
            data: {
              conversationId: ctx.conversationId,
              role: 'assistant',
              content: accumulatedText,
              provider: ctx.provider,
              model: ctx.model,
              promptTokens: totalUsage.promptTokens,
              completionTokens: totalUsage.completionTokens,
            },
          });
          await this.prisma.conversation.update({
            where: { id: ctx.conversationId },
            data: { updatedAt: new Date() },
          });
          yield { type: 'done', messageId: message.id, usage: totalUsage, finishReason: lastFinishReason };
          return;
        }

        // Record the model's tool calls and execute each through ToolsService (validated + audited).
        ctx.workingMessages.push({ role: 'assistant', content: stepText, toolCalls: stepCalls });

        for (const call of stepCalls) {
          yield { type: 'tool_call', callId: call.id, toolId: call.name, arguments: call.arguments };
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
              yield {
                type: 'tool_result',
                callId: call.id,
                toolId: call.name,
                status: 'succeeded',
                invocationId: outcome.invocationId,
              };
              ctx.workingMessages.push({
                role: 'tool',
                toolCallId: call.id,
                name: call.name,
                content: capToolContent(JSON.stringify(outcome.result ?? null)),
              });
            } else {
              yield {
                type: 'tool_result',
                callId: call.id,
                toolId: call.name,
                status: 'pending_approval',
                invocationId: outcome.invocationId,
                approvalId: outcome.approvalId,
                expiresAt: outcome.expiresAt,
              };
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
            yield {
              type: 'tool_result',
              callId: call.id,
              toolId: call.name,
              status: 'failed',
              errorCode,
              message,
            };
            ctx.workingMessages.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: JSON.stringify({ error: errorCode, message }),
            });
          }
        }
      }
    } finally {
      await ctx.dispose();
    }
  }

  private async findOwned(user: AuthenticatedUser, id: string): Promise<Conversation> {
    const conversation = await this.prisma.conversation.findFirst({ where: { id, userId: user.id } });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }
}
