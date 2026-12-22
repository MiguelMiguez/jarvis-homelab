import type { ModelInfo, ProviderInfo, UsageSummary, UsageTimeseries, UsageTimeseriesQuery } from '../interfaces';
import { api } from './api';

/** apps/api AiController (`/ai/*`). Usage endpoints are admin-only. */

interface SignalOption {
  signal?: AbortSignal;
}

export function listProviders(options: SignalOption = {}): Promise<ProviderInfo[]> {
  return api.get<ProviderInfo[]>('/ai/providers', options);
}

export function listModels(providerId: string, options: SignalOption = {}): Promise<ModelInfo[]> {
  return api.get<ModelInfo[]>(`/ai/providers/${encodeURIComponent(providerId)}/models`, options);
}

/** `month`: YYYY-MM (UTC); default current month. */
export function getUsageSummary(month?: string, options: SignalOption = {}): Promise<UsageSummary> {
  return api.get<UsageSummary>('/ai/usage', { ...options, query: { month } });
}

export function getUsageTimeseries(query: UsageTimeseriesQuery, options: SignalOption = {}): Promise<UsageTimeseries> {
  return api.get<UsageTimeseries>('/ai/usage/timeseries', {
    ...options,
    query: { from: query.from, to: query.to, granularity: query.granularity, provider: query.provider },
  });
}
