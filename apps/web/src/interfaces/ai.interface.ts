/** Mirrors apps/api/src/ai/dto/ai.dto.ts. */

import type { ProviderLocality } from './chat.interface';

export interface ProviderCapabilities {
  streaming: boolean;
  tools: boolean;
  vision: boolean;
}

export interface ProviderInfo {
  id: string;
  locality: ProviderLocality;
  isDefault: boolean;
  defaultModel: string;
  capabilities: ProviderCapabilities;
  maxConcurrency: number;
  /** Cloud only. */
  monthlyBudgetUsd: number | null;
}

export interface ModelInfo {
  id: string;
  sizeBytes?: number;
}

export interface UsageRow {
  provider: string;
  model: string;
  requests: number;
  errors: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  avgLatencyMs: number;
}

export interface ProviderBudget {
  provider: string;
  spentUsd: number;
  budgetUsd: number;
}

export interface UsageSummary {
  /** YYYY-MM (UTC). */
  month: string;
  rows: UsageRow[];
  budgets: ProviderBudget[];
}

export const USAGE_GRANULARITIES = ['day', 'hour'] as const;
export type UsageGranularity = (typeof USAGE_GRANULARITIES)[number];

/** Max range per granularity enforced by the API. */
export const TIMESERIES_MAX_DAYS: Record<UsageGranularity, number> = { day: 366, hour: 7 };

export interface UsageTimeseriesQuery {
  /** Inclusive: date (UTC midnight) or date-time with offset. */
  from?: string;
  /** Exclusive. */
  to?: string;
  granularity?: UsageGranularity;
  provider?: string;
}

export interface UsageTimeseriesPoint {
  /** Bucket start (UTC ISO). */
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
  /** Buckets without requests are omitted (zero-fill client side). */
  points: UsageTimeseriesPoint[];
}
