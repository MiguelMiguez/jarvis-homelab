import type { UsageGranularity, UsageTimeseriesPoint } from '../interfaces';

const STEP_MS: Record<UsageGranularity, number> = { day: 86_400_000, hour: 3_600_000 };

/** Safety cap: the API allows 366 days or 7 days of hours (≤ 366 buckets). */
const MAX_BUCKETS = 10_000;

export interface BucketAggregate {
  /** Bucket start, UTC ISO. */
  bucket: string;
  requests: number;
  errors: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  /** Request-weighted mean; null when the bucket has no requests (chart gap, not zero). */
  avgLatencyMs: number | null;
  tokensByProvider: Record<string, number>;
  costByProvider: Record<string, number>;
  requestsByProvider: Record<string, number>;
}

export interface AggregatedTimeseries {
  buckets: BucketAggregate[];
  /** Providers present in the data, sorted. */
  providers: string[];
}

function floorToBucket(time: number, granularity: UsageGranularity): number {
  const step = STEP_MS[granularity];
  return Math.floor(time / step) * step;
}

/** Bucket starts in [from, to) as UTC ISO strings (from is floored to its bucket). */
export function bucketStarts(from: string, to: string, granularity: UsageGranularity): string[] {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (Number.isNaN(start) || Number.isNaN(end) || start >= end) return [];
  const step = STEP_MS[granularity];
  const result: string[] = [];
  for (let t = floorToBucket(start, granularity); t < end && result.length < MAX_BUCKETS; t += step) {
    result.push(new Date(t).toISOString());
  }
  return result;
}

function emptyBucket(bucket: string): BucketAggregate {
  return {
    bucket,
    requests: 0,
    errors: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    avgLatencyMs: null,
    tokensByProvider: {},
    costByProvider: {},
    requestsByProvider: {},
  };
}

const add = (record: Record<string, number>, key: string, value: number) => {
  record[key] = (record[key] ?? 0) + value;
};

/**
 * Sums the API points (one per bucket + provider + model) into one row per bucket, zero-filling
 * the buckets the API omits and giving every provider a 0 entry in every bucket (stacked charts).
 */
export function aggregateTimeseries(
  points: readonly UsageTimeseriesPoint[],
  from: string,
  to: string,
  granularity: UsageGranularity,
): AggregatedTimeseries {
  const byBucket = new Map<string, BucketAggregate>();
  for (const bucket of bucketStarts(from, to, granularity)) byBucket.set(bucket, emptyBucket(bucket));

  const providers = new Set<string>();
  const latencyWeight = new Map<string, number>();

  for (const point of points) {
    const time = Date.parse(point.bucket);
    if (Number.isNaN(time)) continue;
    const key = new Date(floorToBucket(time, granularity)).toISOString();
    const row = byBucket.get(key);
    if (!row) continue; // outside the requested range
    providers.add(point.provider);
    const tokens = point.promptTokens + point.completionTokens;
    row.requests += point.requests;
    row.errors += point.errorCount;
    row.promptTokens += point.promptTokens;
    row.completionTokens += point.completionTokens;
    row.totalTokens += tokens;
    row.costUsd += point.costUsd;
    add(row.tokensByProvider, point.provider, tokens);
    add(row.costByProvider, point.provider, point.costUsd);
    add(row.requestsByProvider, point.provider, point.requests);
    latencyWeight.set(key, (latencyWeight.get(key) ?? 0) + point.avgLatencyMs * point.requests);
  }

  const providerList = [...providers].sort();
  const buckets = [...byBucket.values()].map((row) => {
    for (const provider of providerList) {
      row.tokensByProvider[provider] ??= 0;
      row.costByProvider[provider] ??= 0;
      row.requestsByProvider[provider] ??= 0;
    }
    const weight = latencyWeight.get(row.bucket);
    row.avgLatencyMs = row.requests > 0 && weight !== undefined ? Math.round(weight / row.requests) : null;
    row.costUsd = Math.round(row.costUsd * 1e6) / 1e6;
    return row;
  });

  return { buckets, providers: providerList };
}

/** Axis label for a UTC bucket. */
export function formatBucketLabel(bucket: string, granularity: UsageGranularity): string {
  const date = new Date(bucket);
  if (Number.isNaN(date.getTime())) return bucket;
  const options: Intl.DateTimeFormatOptions =
    granularity === 'day'
      ? { day: '2-digit', month: '2-digit', timeZone: 'UTC' }
      : { day: '2-digit', month: '2-digit', hour: '2-digit', hourCycle: 'h23', timeZone: 'UTC' };
  return new Intl.DateTimeFormat('es-AR', options).format(date);
}
