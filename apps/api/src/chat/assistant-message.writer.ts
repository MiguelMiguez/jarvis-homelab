import type { Logger } from '@nestjs/common';
import type { TokenUsage } from '../ai/llm.types.js';
import type { PrismaService } from '../database/prisma.service.js';
import type { MessageStatus, Prisma } from '../generated/prisma/client.js';
import type { MessageExecutionTrace } from './chat-trace.types.js';

/** Throttle of the partial reply persisted while generating (ADR-0025). */
export const PERSIST_INTERVAL_MS = 1_000;
export const PERSIST_MAX_PENDING_CHARS = 2_000;
export const ERROR_MESSAGE_MAX_CHARS = 500;

export interface WriterOptions {
  intervalMs: number;
  maxPendingChars: number;
  now: () => number;
}

export interface FinalizeInput {
  status: Extract<MessageStatus, 'complete' | 'error' | 'cancelled'>;
  usage: TokenUsage;
  errorCode?: string;
  errorMessage?: string;
  trace?: MessageExecutionTrace;
}

type MessageClient = Pick<PrismaService, 'message'>;

/**
 * Persists the assistant message of one generation: partial content at most every
 * `intervalMs` or `maxPendingChars` (writes are serialized, never concurrent), and the final
 * state once. A failed intermediate write is logged and skipped: the next one carries the full text.
 */
export class AssistantMessageWriter {
  private content = '';
  private status: 'pending' | 'streaming' = 'pending';
  private persistedChars = 0;
  private lastFlushAt: number;
  private chain: Promise<void> = Promise.resolve();
  private readonly options: WriterOptions;

  constructor(
    private readonly prisma: MessageClient,
    readonly messageId: string,
    private readonly logger: Pick<Logger, 'warn'>,
    options: Partial<WriterOptions> = {},
  ) {
    this.options = {
      intervalMs: options.intervalMs ?? PERSIST_INTERVAL_MS,
      maxPendingChars: options.maxPendingChars ?? PERSIST_MAX_PENDING_CHARS,
      now: options.now ?? Date.now,
    };
    this.lastFlushAt = this.options.now();
  }

  append(text: string): void {
    this.content += text;
    if (this.status === 'pending') {
      this.status = 'streaming';
      this.flush();
      return;
    }
    const due = this.options.now() - this.lastFlushAt >= this.options.intervalMs;
    const large = this.content.length - this.persistedChars >= this.options.maxPendingChars;
    if (due || large) this.flush();
  }

  /** Tool activity: mark the row as streaming and store the text produced so far (a tool may be slow). */
  checkpoint(): void {
    if (this.status === 'pending' || this.content.length !== this.persistedChars) {
      this.status = 'streaming';
      this.flush();
    }
  }

  /** Waits for pending partial writes, then stores the final state. */
  async finalize(input: FinalizeInput): Promise<void> {
    await this.chain;
    await this.prisma.message.update({
      where: { id: this.messageId },
      data: {
        content: this.content,
        status: input.status,
        errorCode: input.errorCode ?? null,
        errorMessage: input.errorMessage?.slice(0, ERROR_MESSAGE_MAX_CHARS) ?? null,
        promptTokens: input.usage.promptTokens,
        completionTokens: input.usage.completionTokens,
        ...(input.trace !== undefined && { trace: input.trace as unknown as Prisma.InputJsonValue }),
      },
    });
  }

  private flush(): void {
    const content = this.content;
    const status = this.status;
    this.persistedChars = content.length;
    this.lastFlushAt = this.options.now();
    this.chain = this.chain
      .then(async () => {
        await this.prisma.message.update({ where: { id: this.messageId }, data: { content, status } });
      })
      .catch((error: unknown) => {
        this.logger.warn(`Partial reply not persisted (${this.messageId}): ${(error as Error).message}`);
      });
  }
}
