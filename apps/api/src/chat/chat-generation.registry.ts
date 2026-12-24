import { ConflictException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { ChatGeneration } from './chat-generation.js';

export const GENERATION_IN_PROGRESS = 'generation_in_progress';
export const TOO_MANY_GENERATIONS = 'too_many_generations';

/**
 * In-memory owner of the chat replies being generated (ADR-0025). One generation per
 * conversation and at most CHAT_MAX_ACTIVE_GENERATIONS_PER_USER per user. Single API instance:
 * an API restart loses the jobs (ChatGenerationRecovery marks their rows as interrupted).
 */
@Injectable()
export class ChatGenerationRegistry {
  private readonly active = new Map<string, ChatGeneration>();

  constructor(private readonly config: AppConfigService) {}

  /** Reserves the conversation for a new generation, or throws 409/429 with a stable `code`. */
  start(conversationId: string, userId: string): ChatGeneration {
    if (this.active.has(conversationId)) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: GENERATION_IN_PROGRESS,
        message: 'A reply is already being generated in this conversation',
      });
    }
    const limit = this.config.chat.maxActiveGenerationsPerUser;
    if (this.countForUser(userId) >= limit) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: TOO_MANY_GENERATIONS,
          message: `Too many replies being generated at once (max ${limit})`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const generation = new ChatGeneration(conversationId, userId, (g) => {
      if (this.active.get(conversationId) === g) this.active.delete(conversationId);
    });
    this.active.set(conversationId, generation);
    return generation;
  }

  get(conversationId: string): ChatGeneration | undefined {
    return this.active.get(conversationId);
  }

  countForUser(userId: string): number {
    let count = 0;
    for (const generation of this.active.values()) if (generation.userId === userId) count += 1;
    return count;
  }
}
