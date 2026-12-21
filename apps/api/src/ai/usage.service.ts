import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { LlmUsageOutcome } from '../generated/prisma/client.js';
import type { ProviderLocality, TokenUsage } from './llm.types.js';

export interface UsageRecord {
  userId?: string;
  conversationId?: string;
  provider: string;
  locality: ProviderLocality;
  model: string;
  usage?: TokenUsage;
  costUsd: number;
  latencyMs: number;
  firstTokenMs?: number;
  outcome: LlmUsageOutcome;
  errorCode?: string;
}

export interface UsageSummaryRow {
  provider: string;
  model: string;
  requests: number;
  errors: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  avgLatencyMs: number;
}

/** Calendar month in UTC: [start, end). */
export function monthRange(month: string): { start: Date; end: Date } {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return { start: new Date(Date.UTC(year, mon - 1, 1)), end: new Date(Date.UTC(year, mon, 1)) };
}

export function currentMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

@Injectable()
export class UsageService {
  private readonly logger = new Logger(UsageService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Never throws: losing a metric must not break a chat response. */
  async record(entry: UsageRecord): Promise<void> {
    try {
      await this.prisma.llmUsage.create({
        data: {
          userId: entry.userId ?? null,
          conversationId: entry.conversationId ?? null,
          provider: entry.provider,
          locality: entry.locality,
          model: entry.model.slice(0, 128),
          promptTokens: entry.usage?.promptTokens ?? 0,
          completionTokens: entry.usage?.completionTokens ?? 0,
          costUsd: entry.costUsd.toFixed(6),
          latencyMs: Math.round(entry.latencyMs),
          firstTokenMs: entry.firstTokenMs === undefined ? null : Math.round(entry.firstTokenMs),
          outcome: entry.outcome,
          errorCode: entry.errorCode ?? null,
        },
      });
    } catch (error) {
      this.logger.error(`Failed to record LLM usage: ${error instanceof Error ? error.message : 'unknown'}`);
    }
  }

  async monthToDateCostUsd(provider: string, now = new Date()): Promise<number> {
    const { start } = monthRange(currentMonth(now));
    const result = await this.prisma.llmUsage.aggregate({
      where: { provider, createdAt: { gte: start } },
      _sum: { costUsd: true },
    });
    return Number(result._sum.costUsd ?? 0);
  }

  /** Totals of one user for a UTC month (used by the `ai.my_usage` tool). */
  async userTotals(userId: string, month: string): Promise<{ requests: number; promptTokens: number; completionTokens: number; costUsd: number }> {
    const { start, end } = monthRange(month);
    const result = await this.prisma.llmUsage.aggregate({
      where: { userId, createdAt: { gte: start, lt: end } },
      _count: { _all: true },
      _sum: { promptTokens: true, completionTokens: true, costUsd: true },
    });
    return {
      requests: result._count._all,
      promptTokens: result._sum.promptTokens ?? 0,
      completionTokens: result._sum.completionTokens ?? 0,
      costUsd: Number(result._sum.costUsd ?? 0),
    };
  }

  async summary(month: string): Promise<UsageSummaryRow[]> {
    const { start, end } = monthRange(month);
    const where = { createdAt: { gte: start, lt: end } };
    const [all, errors] = await Promise.all([
      this.prisma.llmUsage.groupBy({
        by: ['provider', 'model'],
        where,
        _count: { _all: true },
        _sum: { promptTokens: true, completionTokens: true, costUsd: true },
        _avg: { latencyMs: true },
        orderBy: [{ provider: 'asc' }, { model: 'asc' }],
      }),
      this.prisma.llmUsage.groupBy({
        by: ['provider', 'model'],
        where: { ...where, outcome: 'error' },
        _count: { _all: true },
      }),
    ]);
    const errorCount = new Map(errors.map((e) => [`${e.provider}\u0000${e.model}`, e._count._all]));
    return all.map((row) => ({
      provider: row.provider,
      model: row.model,
      requests: row._count._all,
      errors: errorCount.get(`${row.provider}\u0000${row.model}`) ?? 0,
      promptTokens: row._sum.promptTokens ?? 0,
      completionTokens: row._sum.completionTokens ?? 0,
      costUsd: Number(row._sum.costUsd ?? 0),
      avgLatencyMs: Math.round(row._avg.latencyMs ?? 0),
    }));
  }
}
