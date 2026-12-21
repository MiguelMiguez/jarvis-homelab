import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { DependencyState, ReadinessResponseDto } from './readiness-response.dto.js';

export const READINESS_TIMEOUT_MS = 2_000;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async readiness(): Promise<ReadinessResponseDto> {
    const database = await this.checkDatabase();
    return { status: database === 'up' ? 'ok' : 'unavailable', checks: { database } };
  }

  private async checkDatabase(): Promise<DependencyState> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), READINESS_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.prisma.$queryRaw`SELECT 1`, timeout]);
      return 'up';
    } catch (error) {
      this.logger.warn(
        `Database readiness check failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
