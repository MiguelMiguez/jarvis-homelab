import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  UsageService,
  resolveTimeseriesRange,
  timeseriesQuery,
  toTimeseriesPoint,
  type TimeseriesRow,
} from './usage.service.js';

const NOW = new Date('2026-12-21T15:45:00Z');

describe('resolveTimeseriesRange', () => {
  it('defaults to the last 30 days by day, ending at the next UTC midnight', () => {
    expect(resolveTimeseriesRange({}, NOW)).toEqual({
      from: new Date('2026-11-22T00:00:00Z'),
      to: new Date('2026-12-22T00:00:00Z'),
      granularity: 'day',
    });
  });

  it('derives the missing bound from the given one', () => {
    expect(resolveTimeseriesRange({ to: '2026-06-01' }, NOW).from).toEqual(new Date('2026-05-02T00:00:00Z'));
    expect(resolveTimeseriesRange({ from: '2026-12-01' }, NOW).to).toEqual(new Date('2026-12-22T00:00:00Z'));
  });

  it('honours explicit offsets', () => {
    const range = resolveTimeseriesRange({ from: '2026-12-21T00:00:00-03:00', to: '2026-12-21T06:00:00Z', granularity: 'hour' }, NOW);
    expect(range.from.toISOString()).toBe('2026-12-21T03:00:00.000Z');
  });

  it.each([
    [{ from: '2026-12-10', to: '2026-12-10' }, /earlier than to/],
    [{ from: '2026-12-11', to: '2026-12-10' }, /earlier than to/],
    [{ from: '2025-01-01', to: '2026-12-01' }, /max 366 days/],
    [{ from: '2026-12-01', to: '2026-12-09', granularity: 'hour' as const }, /max 7 days/],
  ])('rejects %o', (query, message) => {
    expect(() => resolveTimeseriesRange(query, NOW)).toThrow(BadRequestException);
    expect(() => resolveTimeseriesRange(query, NOW)).toThrow(message);
  });

  it('accepts exactly the maximum range', () => {
    expect(() => resolveTimeseriesRange({ from: '2025-12-01', to: '2026-12-02' }, NOW)).not.toThrow();
    expect(() => resolveTimeseriesRange({ from: '2026-12-01', to: '2026-12-08', granularity: 'hour' }, NOW)).not.toThrow();
  });
});

describe('timeseriesQuery', () => {
  const range = { from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-08T00:00:00Z'), granularity: 'day' as const };

  it('binds every value as a parameter (nothing interpolated into the SQL text)', () => {
    const query = timeseriesQuery(range, "x' OR '1'='1");

    expect(query.values).toEqual(['day', range.from, range.to, "x' OR '1'='1"]);
    // `text` is the PostgreSQL form ($n placeholders) sent by the pg adapter.
    expect(query.text).not.toContain("x' OR");
    expect(query.text).not.toContain('2026-12');
    expect(query.text).toMatch(/date_trunc\(\$1, created_at, 'UTC'\)/);
    expect(query.text).toMatch(/created_at >= \$2 AND created_at < \$3\s+AND provider = \$4/);
    expect(query.text).toMatch(/GROUP BY 1, 2, 3/);
  });

  it('omits the provider filter when no provider is given', () => {
    const query = timeseriesQuery(range);

    expect(query.values).toEqual(['day', range.from, range.to]);
    expect(query.text).not.toContain('provider =');
  });
});

describe('toTimeseriesPoint', () => {
  it('serializes the bucket and rounds cost and latency', () => {
    const row: TimeseriesRow = {
      bucket: new Date('2026-12-21T00:00:00Z'),
      provider: 'openai',
      model: 'gpt-test',
      requests: 3,
      promptTokens: 1200,
      completionTokens: 300,
      costUsd: 0.0016230000000000001,
      avgLatencyMs: 233.3333,
      errorCount: 1,
    };

    expect(toTimeseriesPoint(row)).toEqual({
      bucket: '2026-12-21T00:00:00.000Z',
      provider: 'openai',
      model: 'gpt-test',
      requests: 3,
      promptTokens: 1200,
      completionTokens: 300,
      costUsd: 0.001623,
      avgLatencyMs: 233,
      errorCount: 1,
    });
  });
});

describe('UsageService.timeseries', () => {
  function setup(rows: TimeseriesRow[]) {
    const queryRaw = vi.fn((_query: Prisma.Sql) => Promise.resolve(rows));
    return { service: new UsageService({ $queryRaw: queryRaw } as unknown as PrismaService), queryRaw };
  }

  it('returns the effective range and one point per bucket/provider/model', async () => {
    const { service, queryRaw } = setup([
      { bucket: new Date('2026-12-20T00:00:00Z'), provider: 'ollama', model: 'qwen2.5:7b', requests: 2, promptTokens: 10, completionTokens: 20, costUsd: 0, avgLatencyMs: 150, errorCount: 0 },
      { bucket: new Date('2026-12-21T00:00:00Z'), provider: 'ollama', model: 'qwen2.5:7b', requests: 1, promptTokens: 5, completionTokens: 0, costUsd: 0, avgLatencyMs: 90, errorCount: 1 },
    ]);

    const result = await service.timeseries({ provider: 'ollama' }, NOW);

    expect(result).toEqual({
      from: '2026-11-22T00:00:00.000Z',
      to: '2026-12-22T00:00:00.000Z',
      granularity: 'day',
      points: [
        expect.objectContaining({ bucket: '2026-12-20T00:00:00.000Z', requests: 2, errorCount: 0 }),
        expect.objectContaining({ bucket: '2026-12-21T00:00:00.000Z', requests: 1, errorCount: 1, avgLatencyMs: 90 }),
      ],
    });
    expect(queryRaw.mock.calls[0]![0].values).toContain('ollama');
  });

  it('does not query the database when the range is invalid', async () => {
    const { service, queryRaw } = setup([]);

    await expect(service.timeseries({ from: '2026-12-21', to: '2026-12-01' }, NOW)).rejects.toThrow(BadRequestException);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
