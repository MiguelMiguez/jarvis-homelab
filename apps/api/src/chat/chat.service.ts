import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AiService, type AiStreamEvent } from '../ai/ai.service.js';
import type { TokenUsage, FinishReason, ProviderLocality } from '../ai/llm.types.js';
import type { AuthenticatedUser } from '../auth/auth.constants.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Conversation, Message } from '../generated/prisma/client.js';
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

export type ReplyEvent =
  | { type: 'delta'; text: string }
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

    let stream: AsyncGenerator<AiStreamEvent> | undefined;
    try {
      const history = await this.prisma.message.findMany({
        where: { conversationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: HISTORY_MAX_MESSAGES,
        select: { role: true, content: true },
      });

      stream = this.ai.streamChat({
        userId: user.id,
        conversationId,
        providerId: dto.provider,
        model: dto.model,
        temperature: dto.temperature,
        messages: buildContext(history.reverse(), dto.content),
        sensitivity: conversation.sensitivity,
        signal,
      });
      const first = await stream.next();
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
      const started = stream;
      let disposed = false;
      const dispose = async () => {
        if (disposed) return;
        disposed = true;
        this.generating.delete(conversationId);
        await started.return(undefined);
      };
      return {
        userMessage: toMessageDto(userMessage),
        start: { provider, model, locality },
        events: this.relay(conversationId, stream, provider, model, dispose),
        dispose,
      };
    } catch (error) {
      this.generating.delete(conversationId);
      await stream?.return(undefined);
      throw error;
    }
  }

  /** Forwards deltas, stores the assistant message on completion, always disposes. */
  private async *relay(
    conversationId: string,
    stream: AsyncGenerator<AiStreamEvent>,
    provider: string,
    model: string,
    dispose: () => Promise<void>,
  ): AsyncGenerator<ReplyEvent> {
    let text = '';
    try {
      for await (const event of stream) {
        if (event.type === 'delta') {
          text += event.text;
          yield event;
        } else if (event.type === 'done') {
          // Partial answers (error/cancel) are not stored: only complete replies.
          const message = await this.prisma.message.create({
            data: {
              conversationId,
              role: 'assistant',
              content: text,
              provider,
              model,
              promptTokens: event.usage.promptTokens,
              completionTokens: event.usage.completionTokens,
            },
          });
          await this.prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
          yield { type: 'done', messageId: message.id, usage: event.usage, finishReason: event.finishReason };
        }
      }
    } finally {
      await dispose();
    }
  }

  private async findOwned(user: AuthenticatedUser, id: string): Promise<Conversation> {
    const conversation = await this.prisma.conversation.findFirst({ where: { id, userId: user.id } });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }
}
