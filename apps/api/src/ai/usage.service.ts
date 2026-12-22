import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma, type LlmUsageOutcome } from '../generated/prisma/client.js';
import type { UsageGranularity } from './dto/ai.dto.js';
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

const DAY_MS = 86_400_000;
export const TIMESERIES_DEFAULT_DAYS = 30;
/** Bounds the number of buckets (and the query cost) per granularity. */
export const TIMESERIES_MAX_DAYS: Record<UsageGranularity, number> = { day: 366, hour: 7 };

export interface TimeseriesQuery {
  from?: string;
  to?: string;
  granularity?: UsageGranularity;
  provider?: string;
}

export interface TimeseriesRange {
  from: Date;
  to: Date;
  granularity: UsageGranularity;
}

export interface UsageTimeseriesPoint {
  bucket: string;
  provider: string;
  model: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  avgLatencyMs: number;
  errorCount: number;
}

export interface UsageTimeseries {
  from: string;
  to: string;
  granularity: UsageGranularity;
  points: UsageTimeseriesPoint[];
}

/** Row shape of the aggregate query (numeric aggregates are cast to int/float8 in SQL). */
export interface TimeseriesRow {
  bucket: Date;
  provider: string;
  model: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  avgLatencyMs: number;
  errorCount: number;
}

/**
 * Applies defaults (last 30 days ending at the next UTC midnight) and the cross-field rules the
 * DTO cannot express: from < to (`to` is exclusive) and a maximum range per granularity.
 */
export function resolveTimeseriesRange(query: TimeseriesQuery, now = new Date()): TimeseriesRange {
  const granularity = query.granularity ?? 'day';
  const nextUtcMidnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const to = query.to ? new Date(query.to) : nextUtcMidnight;
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - TIMESERIES_DEFAULT_DAYS * DAY_MS);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new BadRequestException('from and to must be valid dates');
  }
  if (from.getTime() >= to.getTime()) {
    throw new BadRequestException('from must be earlier than to (to is exclusive)');
  }
  const maxDays = TIMESERIES_MAX_DAYS[granularity];
  if (to.getTime() - from.getTime() > maxDays * DAY_MS) {
    throw new BadRequestException(`range too large for granularity ${granularity} (max ${maxDays} days)`);
  }
  return { from, to, granularity };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function toTimeseriesPoint(row: TimeseriesRow): UsageTimeseriesPoint {
  return {
    bucket: row.bucket.toISOString(),
    provider: row.provider,
    model: row.model,
    requests: Number(row.requests),
    promptTokens: Number(row.promptTokens),
    completionTokens: Number(row.completionTokens),
    costUsd: round6(Number(row.costUsd)),
    avgLatencyMs: Math.round(Number(row.avgLatencyMs)),
    errorCount: Number(row.errorCount),
  };
}

/**
 * Parameterized aggregate (Prisma.sql: every value is a bind parameter, nothing is interpolated).
 * date_trunc(field, timestamptz, 'UTC') buckets in UTC regardless of the session timezone.
 */
export function timeseriesQuery(range: TimeseriesRange, provider?: string): Prisma.Sql {
  const providerFilter = provider === undefined ? Prisma.empty : Prisma.sql`AND provider = ${provider}`;
  return Prisma.sql`
    SELECT date_trunc(${range.granularity}, created_at, 'UTC') AS bucket,
           provider,
           model,
           count(*)::int AS "requests",
           coalesce(sum(prompt_tokens), 0)::float8 AS "promptTokens",
           coalesce(sum(completion_tokens), 0)::float8 AS "completionTokens",
           coalesce(sum(cost_usd), 0)::float8 AS "costUsd",
           coalesce(avg(latency_ms), 0)::float8 AS "avgLatencyMs",
           (count(*) FILTER (WHERE outcome = 'error'))::int AS "errorCount"
      FROM llm_usage
     WHERE created_at >= ${range.from} AND created_at < ${range.to} ${providerFilter}
     GROUP BY 1, 2, 3
     ORDER BY 1, 2, 3`;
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

  /** Usage per UTC bucket + provider + model (admin dashboard). */
  async timeseries(query: TimeseriesQuery, now = new Date()): Promise<UsageTimeseries> {
    const range = resolveTimeseriesRange(query, now);
    const rows = await this.prisma.$queryRaw<TimeseriesRow[]>(timeseriesQuery(range, query.provider));
    return {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      granularity: range.granularity,
      points: rows.map(toTimeseriesPoint),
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
