import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';

export const INTERRUPTED_CODE = 'interrupted';
export const INTERRUPTED_MESSAGE = 'Respuesta interrumpida por reinicio de la API';

/**
 * Generations live in memory (ADR-0025): rows left `pending`/`streaming` by a previous process
 * can never finish. On startup they become `error` (code `interrupted`), keeping the partial text.
 * Only rows created before this process booted are touched, so new generations are never hit.
 * Runs in the background: a database outage must not prevent the API from starting.
 */
@Injectable()
export class ChatGenerationRecovery implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChatGenerationRecovery.name);
  private readonly bootedAt = new Date();

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    void this.recoverInterrupted();
  }

  /** Returns how many rows were marked (0 on failure, which is only logged). */
  async recoverInterrupted(): Promise<number> {
    try {
      const { count } = await this.prisma.message.updateMany({
        where: { status: { in: ['pending', 'streaming'] }, createdAt: { lt: this.bootedAt } },
        data: { status: 'error', errorCode: INTERRUPTED_CODE, errorMessage: INTERRUPTED_MESSAGE },
      });
      if (count > 0) this.logger.warn(`Marked ${count} interrupted chat repl${count === 1 ? 'y' : 'ies'} as error`);
      return count;
    } catch (error) {
      this.logger.warn(`Could not recover interrupted chat replies: ${(error as Error).message}`);
      return 0;
    }
  }
}
