import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { SystemStatusService } from './system-status.service.js';

export const METRIC_RETENTION_DAYS = 14;
export const METRIC_MAX_CHART_POINTS = 240;

export interface MetricPoint {
  capturedAt: string;
  cpuLoad1m: number | null;
  cpuUsagePct: number | null;
  cpuTempC: number | null;
  memoryUsedPct: number | null;
  diskRootPct: number | null;
  diskDataPct: number | null;
  gpuTempC: number | null;
  gpuUtilPct: number | null;
  gpuVramPct: number | null;
  containersRunning: number | null;
  containersUnhealthy: number | null;
  warningCount: number;
}

export interface MetricAnomaly {
  metric: string;
  severity: 'warning' | 'critical';
  message: string;
  currentValue: number;
  baselineValue: number | null;
}

export interface MetricsSummary {
  sampleCount: number;
  avgMemoryUsedPct: number | null;
  maxMemoryUsedPct: number | null;
  avgCpuUsagePct: number | null;
  maxGpuTempC: number | null;
  latestDiskRootPct: number | null;
  latestDiskDataPct: number | null;
}

export interface MetricsHistoryReport {
  hours: number;
  from: string;
  to: string;
  samples: MetricPoint[];
  anomalies: MetricAnomaly[];
  summary: MetricsSummary;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

function average(values: (number | null)[]): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length === 0) return null;
  return round1(valid.reduce((acc, v) => acc + v, 0) / valid.length);
}

function maxOf(values: (number | null)[]): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length === 0) return null;
  return round1(Math.max(...valid));
}

function downsample<T>(items: readonly T[], maxPoints: number): T[] {
  if (items.length <= maxPoints) return [...items];
  const out: T[] = [];
  const step = (items.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    out.push(items[Math.round(i * step)]!);
  }
  return out;
}

/** Deterministic, zero-ML anomaly rules tuned for a 16 GB / single-GPU homelab (ADR-0014). */
export function detectMetricAnomalies(samples: readonly MetricPoint[]): MetricAnomaly[] {
  if (samples.length === 0) return [];
  const anomalies: MetricAnomaly[] = [];
  const latest = samples.at(-1)!;
  const last3 = samples.slice(-3);

  // 1) Sustained high RAM.
  if (last3.length >= 3 && last3.every((s) => s.memoryUsedPct !== null && s.memoryUsedPct >= 88)) {
    const val = round1(latest.memoryUsedPct!);
    anomalies.push({
      metric: 'memory_used_pct',
      severity: val >= 93 ? 'critical' : 'warning',
      message: `RAM sostenida alta (${val}% en las últimas ${last3.length} muestras)`,
      currentValue: val,
      baselineValue: average(samples.map((s) => s.memoryUsedPct)),
    });
  } else if (samples.length >= 7 && latest.memoryUsedPct !== null && latest.memoryUsedPct >= 80) {
    // 2) Sudden RAM spike vs prior baseline.
    const baseline = average(samples.slice(0, -1).map((s) => s.memoryUsedPct));
    if (baseline !== null && latest.memoryUsedPct - baseline >= 20) {
      anomalies.push({
        metric: 'memory_used_pct',
        severity: 'warning',
        message: `Pico repentino de RAM (${round1(latest.memoryUsedPct)}% vs promedio ${baseline}%)`,
        currentValue: round1(latest.memoryUsedPct),
        baselineValue: baseline,
      });
    }
  }

  // 3) Sustained high GPU / CPU temperatures.
  if (last3.length >= 3 && last3.every((s) => s.gpuTempC !== null && s.gpuTempC >= 82)) {
    const val = round1(latest.gpuTempC!);
    anomalies.push({
      metric: 'gpu_temp_c',
      severity: val >= 88 ? 'critical' : 'warning',
      message: `Temperatura de GPU sostenida alta (${val}°C)`,
      currentValue: val,
      baselineValue: average(samples.map((s) => s.gpuTempC)),
    });
  }
  if (last3.length >= 3 && last3.every((s) => s.cpuTempC !== null && s.cpuTempC >= 82)) {
    const val = round1(latest.cpuTempC!);
    anomalies.push({
      metric: 'cpu_temp_c',
      severity: val >= 88 ? 'critical' : 'warning',
      message: `Temperatura de CPU sostenida alta (${val}°C)`,
      currentValue: val,
      baselineValue: average(samples.map((s) => s.cpuTempC)),
    });
  }

  // 4) Disk pressure or rapid growth (+5 pp inside the window).
  const checkDisk = (metric: 'disk_root_pct' | 'disk_data_pct', label: string, pick: (s: MetricPoint) => number | null) => {
    const latestVal = pick(latest);
    if (latestVal === null) return;
    const firstWithVal = samples.find((s) => pick(s) !== null);
    const firstVal = firstWithVal ? pick(firstWithVal) : null;
    if (latestVal >= 88) {
      anomalies.push({
        metric,
        severity: latestVal >= 93 ? 'critical' : 'warning',
        message: `Disco ${label} casi lleno (${round1(latestVal)}%)`,
        currentValue: round1(latestVal),
        baselineValue: firstVal !== null ? round1(firstVal) : null,
      });
    } else if (firstVal !== null && latestVal - firstVal >= 5) {
      anomalies.push({
        metric,
        severity: 'warning',
        message: `Crecimiento rápido en disco ${label}: +${round1(latestVal - firstVal)} pp (ahora ${round1(latestVal)}%)`,
        currentValue: round1(latestVal),
        baselineValue: round1(firstVal),
      });
    }
  };
  checkDisk('disk_root_pct', '/', (s) => s.diskRootPct);
  checkDisk('disk_data_pct', '/srv/data', (s) => s.diskDataPct);

  // 5) Persistent unhealthy containers.
  const last2 = samples.slice(-2);
  if (last2.length >= 2 && last2.every((s) => (s.containersUnhealthy ?? 0) > 0)) {
    anomalies.push({
      metric: 'containers_unhealthy',
      severity: 'critical',
      message: `${latest.containersUnhealthy} contenedor(es) unhealthy de forma persistente`,
      currentValue: latest.containersUnhealthy ?? 0,
      baselineValue: 0,
    });
  }

  return anomalies;
}

/**
 * Lightweight PostgreSQL metrics history & anomaly detection (replaces Prometheus/Grafana, ADR-0014).
 */
@Injectable()
export class MetricsHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly systemStatus: SystemStatusService,
  ) {}

  async recordSample(now = new Date()): Promise<MetricPoint> {
    const status = await this.systemStatus.status(now.getTime());
    const rootDisk = status.disks.available ? status.disks.items.find((d) => d.path === '/') : undefined;
    const dataDisk = status.disks.available ? status.disks.items.find((d) => d.path === '/srv/data') : undefined;
    const running = status.containers.available
      ? status.containers.items.filter((c) => c.state === 'running').length
      : null;
    const unhealthy = status.containers.available
      ? status.containers.items.filter((c) => c.health === 'unhealthy').length
      : null;

    const created = await this.prisma.metricSample.create({
      data: {
        capturedAt: now,
        cpuLoad1m: status.host.available ? status.host.cpu.loadAverage[0] : null,
        cpuUsagePct: status.host.available ? (status.host.cpu.usagePercent ?? null) : null,
        cpuTempC: status.temperatures.available ? (status.temperatures.cpuC ?? null) : null,
        memoryUsedPct: status.host.available ? status.host.memory.usedPercent : null,
        diskRootPct: rootDisk ? rootDisk.usedPercent : null,
        diskDataPct: dataDisk ? dataDisk.usedPercent : null,
        gpuTempC: status.gpu.available ? (status.gpu.temperatureC ?? null) : null,
        gpuUtilPct: status.gpu.available ? (status.gpu.utilizationPercent ?? null) : null,
        gpuVramPct: status.gpu.available ? (status.gpu.vramUsedPercent ?? null) : null,
        containersRunning: running,
        containersUnhealthy: unhealthy,
        warningCount: status.warnings.length,
      },
    });

    const cutoff = new Date(now.getTime() - METRIC_RETENTION_DAYS * 86_400_000);
    await this.prisma.metricSample.deleteMany({ where: { capturedAt: { lt: cutoff } } });

    return this.toPoint(created);
  }

  async getHistory(hours = 24, now = new Date()): Promise<MetricsHistoryReport> {
    const clampedHours = Math.min(336, Math.max(1, Math.trunc(hours)));
    const fromDate = new Date(now.getTime() - clampedHours * 3_600_000);

    const rows = await this.prisma.metricSample.findMany({
      where: { capturedAt: { gte: fromDate } },
      orderBy: { capturedAt: 'asc' },
    });

    const rawPoints = rows.map((r) => this.toPoint(r));
    const latest = rawPoints.at(-1);

    return {
      hours: clampedHours,
      from: fromDate.toISOString(),
      to: now.toISOString(),
      samples: downsample(rawPoints, METRIC_MAX_CHART_POINTS),
      anomalies: detectMetricAnomalies(rawPoints),
      summary: {
        sampleCount: rawPoints.length,
        avgMemoryUsedPct: average(rawPoints.map((p) => p.memoryUsedPct)),
        maxMemoryUsedPct: maxOf(rawPoints.map((p) => p.memoryUsedPct)),
        avgCpuUsagePct: average(rawPoints.map((p) => p.cpuUsagePct)),
        maxGpuTempC: maxOf(rawPoints.map((p) => p.gpuTempC)),
        latestDiskRootPct: latest?.diskRootPct ?? null,
        latestDiskDataPct: latest?.diskDataPct ?? null,
      },
    };
  }

  private toPoint(row: {
    capturedAt: Date;
    cpuLoad1m: number | null;
    cpuUsagePct: number | null;
    cpuTempC: number | null;
    memoryUsedPct: number | null;
    diskRootPct: number | null;
    diskDataPct: number | null;
    gpuTempC: number | null;
    gpuUtilPct: number | null;
    gpuVramPct: number | null;
    containersRunning: number | null;
    containersUnhealthy: number | null;
    warningCount: number;
  }): MetricPoint {
    return {
      capturedAt: row.capturedAt.toISOString(),
      cpuLoad1m: row.cpuLoad1m,
      cpuUsagePct: row.cpuUsagePct,
      cpuTempC: row.cpuTempC,
      memoryUsedPct: row.memoryUsedPct,
      diskRootPct: row.diskRootPct,
      diskDataPct: row.diskDataPct,
      gpuTempC: row.gpuTempC,
      gpuUtilPct: row.gpuUtilPct,
      gpuVramPct: row.gpuVramPct,
      containersRunning: row.containersRunning,
      containersUnhealthy: row.containersUnhealthy,
      warningCount: row.warningCount,
    };
  }
}
