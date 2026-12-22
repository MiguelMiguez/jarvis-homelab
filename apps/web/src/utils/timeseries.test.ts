import { describe, expect, it } from 'vitest';
import type { UsageTimeseriesPoint } from '../interfaces';
import { aggregateTimeseries, bucketStarts } from './timeseries';

function point(overrides: Partial<UsageTimeseriesPoint>): UsageTimeseriesPoint {
  return {
    bucket: '2026-12-01T00:00:00.000Z',
    provider: 'ollama',
    model: 'qwen2.5:7b',
    requests: 1,
    promptTokens: 10,
    completionTokens: 5,
    costUsd: 0,
    avgLatencyMs: 100,
    errorCount: 0,
    ...overrides,
  };
}

describe('bucketStarts', () => {
  it('covers [from, to) by day', () => {
    expect(bucketStarts('2026-12-01', '2026-12-04', 'day')).toEqual([
      '2026-12-01T00:00:00.000Z',
      '2026-12-02T00:00:00.000Z',
      '2026-12-03T00:00:00.000Z',
    ]);
  });

  it('floors an unaligned start and covers hours', () => {
    expect(bucketStarts('2026-12-01T10:30:00Z', '2026-12-01T13:00:00Z', 'hour')).toHaveLength(3);
  });

  it('returns nothing for invalid or empty ranges', () => {
    expect(bucketStarts('2026-12-02', '2026-12-01', 'day')).toEqual([]);
    expect(bucketStarts('nope', '2026-12-01', 'day')).toEqual([]);
  });
});

describe('aggregateTimeseries', () => {
  it('zero-fills omitted buckets and every provider per bucket', () => {
    const { buckets, providers } = aggregateTimeseries(
      [
        point({ bucket: '2026-12-01T00:00:00.000Z', provider: 'ollama' }),
        point({ bucket: '2026-12-03T00:00:00.000Z', provider: 'openai', costUsd: 0.25 }),
      ],
      '2026-12-01',
      '2026-12-04',
      'day',
    );
    expect(providers).toEqual(['ollama', 'openai']);
    expect(buckets).toHaveLength(3);
    expect(buckets[1]).toMatchObject({ requests: 0, totalTokens: 0, costUsd: 0, avgLatencyMs: null });
    expect(buckets[1]?.tokensByProvider).toEqual({ ollama: 0, openai: 0 });
    expect(buckets[2]?.costByProvider).toEqual({ ollama: 0, openai: 0.25 });
  });

  it('sums models of the same bucket and weights latency by requests', () => {
    const { buckets } = aggregateTimeseries(
      [
        point({ model: 'a', requests: 3, avgLatencyMs: 100, errorCount: 1 }),
        point({ model: 'b', requests: 1, avgLatencyMs: 500 }),
      ],
      '2026-12-01',
      '2026-12-02',
      'day',
    );
    expect(buckets[0]).toMatchObject({ requests: 4, errors: 1, totalTokens: 30, avgLatencyMs: 200 });
  });

  it('ignores points outside the range', () => {
    const { buckets, providers } = aggregateTimeseries(
      [point({ bucket: '2026-11-30T00:00:00.000Z' })],
      '2026-12-01',
      '2026-12-02',
      'day',
    );
    expect(buckets[0]?.requests).toBe(0);
    expect(providers).toEqual([]);
  });
});
