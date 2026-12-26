import { vi } from 'vitest';
import {
  MetricsHistoryService,
  detectMetricAnomalies,
  type MetricPoint,
} from './metrics-history.service.js';

const point = (overrides: Partial<MetricPoint> = {}, idx = 0): MetricPoint => ({
  capturedAt: new Date(Date.UTC(2026, 11, 26, 10, idx * 5)).toISOString(),
  cpuLoad1m: 0.4,
  cpuUsagePct: 18,
  cpuTempC: 50,
  memoryUsedPct: 45,
  diskRootPct: 40,
  diskDataPct: 55,
  gpuTempC: 42,
  gpuUtilPct: 5,
  gpuVramPct: 40,
  containersRunning: 15,
  containersUnhealthy: 0,
  warningCount: 0,
  ...overrides,
});

describe('detectMetricAnomalies', () => {
  it('detects sustained RAM, GPU temp, disk growth, and persistent unhealthy containers', () => {
    const samples = [
      point({ diskDataPct: 60 }, 0),
      point({ diskDataPct: 61 }, 1),
      point({ diskDataPct: 62 }, 2),
      point({ diskDataPct: 64, memoryUsedPct: 90, gpuTempC: 84, containersUnhealthy: 1 }, 3),
      point({ diskDataPct: 65, memoryUsedPct: 91, gpuTempC: 85, containersUnhealthy: 1 }, 4),
      point({ diskDataPct: 66, memoryUsedPct: 94, gpuTempC: 89, containersUnhealthy: 1 }, 5),
    ];

    const anomalies = detectMetricAnomalies(samples);
    const metrics = anomalies.map((a) => a.metric);

    expect(metrics).toContain('memory_used_pct');
    expect(metrics).toContain('gpu_temp_c');
    expect(metrics).toContain('disk_data_pct');
    expect(metrics).toContain('containers_unhealthy');
    expect(anomalies.find((a) => a.metric === 'memory_used_pct')?.severity).toBe('critical');
    expect(anomalies.find((a) => a.metric === 'gpu_temp_c')?.severity).toBe('critical');
  });

  it('detects sudden RAM spike against baseline', () => {
    const samples = [
      point({ memoryUsedPct: 40 }, 0),
      point({ memoryUsedPct: 41 }, 1),
      point({ memoryUsedPct: 42 }, 2),
      point({ memoryUsedPct: 40 }, 3),
      point({ memoryUsedPct: 41 }, 4),
      point({ memoryUsedPct: 42 }, 5),
      point({ memoryUsedPct: 83 }, 6),
    ];

    const anomalies = detectMetricAnomalies(samples);
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0]).toMatchObject({ metric: 'memory_used_pct', severity: 'warning' });
  });

  it('returns empty list when metrics are healthy', () => {
    expect(detectMetricAnomalies([point({}, 0), point({}, 1), point({}, 2)])).toEqual([]);
  });
});

describe('MetricsHistoryService', () => {
  it('records a sample from SystemStatusService and prunes expired rows', async () => {
    const now = new Date('2026-12-26T12:00:00.000Z');
    const prisma = {
      metricSample: {
        create: vi.fn(async ({ data }) => ({ ...data, capturedAt: data.capturedAt })),
        deleteMany: vi.fn(async () => ({ count: 2 })),
      },
    };
    const systemStatus = {
      status: vi.fn(async () => ({
        warnings: ['w1'],
        host: { available: true, cpu: { loadAverage: [0.5, 0.4, 0.3], usagePercent: 22 }, memory: { usedPercent: 52 } },
        disks: { available: true, items: [{ path: '/', usedPercent: 40 }, { path: '/srv/data', usedPercent: 60 }] },
        gpu: { available: true, temperatureC: 48, utilizationPercent: 10, vramUsedPercent: 45 },
        temperatures: { available: true, cpuC: 51 },
        containers: { available: true, items: [{ state: 'running', health: 'healthy' }] },
      })),
    };

    const service = new MetricsHistoryService(prisma as never, systemStatus as never);
    const saved = await service.recordSample(now);

    expect(saved.memoryUsedPct).toBe(52);
    expect(saved.diskRootPct).toBe(40);
    expect(saved.diskDataPct).toBe(60);
    expect(saved.containersRunning).toBe(1);
    expect(prisma.metricSample.deleteMany).toHaveBeenCalledTimes(1);
  });
});
