import { useMemo, useState } from 'react';
import { TIMESERIES_MAX_DAYS, type UsageGranularity, type UsageTimeseries } from '../../interfaces';
import { getUsageTimeseries } from '../../services/ai.service';
import { lastDaysRange } from '../../utils/dateRange';
import { aggregateTimeseries, formatBucketLabel } from '../../utils/timeseries';
import { useAsyncResource } from '../useAsyncResource';

export const RANGE_PRESETS = [
  { value: '7', label: '7 días' },
  { value: '30', label: '30 días' },
  { value: '90', label: '90 días' },
] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number]['value'];

/** A chart row: bucket label + flat numeric fields + per-provider maps (dataKey "tokens.ollama"). */
export interface UsageChartRow {
  bucket: string;
  label: string;
  requests: number;
  errors: number;
  costUsd: number;
  avgLatencyMs: number | null;
  tokens: Record<string, number>;
  cost: Record<string, number>;
}

/** Hourly buckets are allowed only for ranges within the API limit (7 days). */
export function isGranularityAllowed(preset: RangePreset, granularity: UsageGranularity): boolean {
  return Number(preset) <= TIMESERIES_MAX_DAYS[granularity];
}

/** Admin usage charts: range presets, granularity and provider filter; zero-filled buckets. */
export function useUsageTimeseries(enabled: boolean) {
  const [preset, setPreset] = useState<RangePreset>('30');
  const [granularity, setGranularityState] = useState<UsageGranularity>('day');
  const [provider, setProvider] = useState('');

  const effectiveGranularity: UsageGranularity = isGranularityAllowed(preset, granularity) ? granularity : 'day';
  // The range is anchored to "today" when the query key changes (fresh on every selection).
  const range = useMemo(() => lastDaysRange(Number(preset)), [preset]);
  const key = enabled ? `${range.from}|${range.to}|${effectiveGranularity}|${provider}` : null;

  const resource = useAsyncResource<UsageTimeseries>(
    (signal) =>
      getUsageTimeseries(
        { from: range.from, to: range.to, granularity: effectiveGranularity, provider: provider || undefined },
        { signal },
      ),
    key,
    'No se pudo cargar la serie de consumo',
  );

  const chart = useMemo(() => {
    const data = resource.data;
    if (!data) return { rows: [] as UsageChartRow[], providers: [] as string[], hasData: false };
    const { buckets, providers } = aggregateTimeseries(data.points, data.from, data.to, data.granularity);
    const rows: UsageChartRow[] = buckets.map((bucket) => ({
      bucket: bucket.bucket,
      label: formatBucketLabel(bucket.bucket, data.granularity),
      requests: bucket.requests,
      errors: bucket.errors,
      costUsd: bucket.costUsd,
      avgLatencyMs: bucket.avgLatencyMs,
      tokens: bucket.tokensByProvider,
      cost: bucket.costByProvider,
    }));
    return { rows, providers, hasData: data.points.length > 0 };
  }, [resource.data]);

  const setGranularity = (next: UsageGranularity) => setGranularityState(next);

  return {
    preset,
    setPreset,
    granularity: effectiveGranularity,
    setGranularity,
    provider,
    setProvider,
    range,
    ...chart,
    loading: resource.loading,
    error: resource.error,
    reload: resource.reload,
  };
}
