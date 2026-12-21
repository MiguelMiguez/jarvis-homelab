import { readFile, statfs } from 'node:fs/promises';
import os from 'node:os';

/** Filesystem access used by the metrics, injectable for tests. */
export interface HostReader {
  readFile(path: string): Promise<string>;
  statfs(path: string): Promise<{ bsize: number; blocks: number; bfree: number; bavail: number }>;
}

export const nodeHostReader: HostReader = {
  readFile: (path) => readFile(path, 'utf8'),
  statfs: (path) => statfs(path),
};

export interface HostMetrics {
  uptimeSeconds: number;
  cpu: { cores: number; model: string; loadAverage: [number, number, number]; loadPerCore1m: number };
  memory: { totalBytes: number; availableBytes: number; usedPercent: number };
  api: { rssBytes: number; memoryLimitBytes: number | null; usedPercentOfLimit: number | null };
}

export interface DiskUsage {
  path: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPercent: number;
}

/** `MemAvailable` from /proc/meminfo, in bytes (null if absent: non-Linux or unreadable). */
export function parseMemAvailable(meminfo: string | null): number | null {
  const match = meminfo?.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
  return match ? Number(match[1]) * 1024 : null;
}

/** cgroup v2 memory.max: a byte count, or "max" for unlimited (null). */
export function parseCgroupLimit(content: string | null): number | null {
  const value = content?.trim();
  if (!value || value === 'max' || !/^\d+$/.test(value)) return null;
  return Number(value);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Host view from inside the API container. The container shares the host kernel, so uptime, load,
 * CPUs and /proc/meminfo describe the host (no lxcfs); the cgroup limit is the container's own.
 */
export async function readHostMetrics(reader: HostReader = nodeHostReader): Promise<HostMetrics> {
  const cpus = os.cpus();
  const [l1, l5, l15] = os.loadavg() as [number, number, number];
  const total = os.totalmem();
  const available = parseMemAvailable(await reader.readFile('/proc/meminfo').catch(() => null)) ?? os.freemem();
  const limit = parseCgroupLimit(await reader.readFile('/sys/fs/cgroup/memory.max').catch(() => null));
  const rss = process.memoryUsage().rss;
  return {
    uptimeSeconds: Math.floor(os.uptime()),
    cpu: {
      cores: cpus.length,
      model: cpus[0]?.model.trim() ?? 'unknown',
      loadAverage: [round1(l1), round1(l5), round1(l15)],
      loadPerCore1m: cpus.length > 0 ? round1(l1 / cpus.length) : 0,
    },
    memory: { totalBytes: total, availableBytes: available, usedPercent: round1(((total - available) / total) * 100) },
    api: { rssBytes: rss, memoryLimitBytes: limit, usedPercentOfLimit: limit ? round1((rss / limit) * 100) : null },
  };
}

/** Same arithmetic as df: used / (used + available to unprivileged users). */
export async function readDiskUsage(path: string, reader: HostReader = nodeHostReader): Promise<DiskUsage> {
  const s = await reader.statfs(path);
  const used = (s.blocks - s.bfree) * s.bsize;
  const available = s.bavail * s.bsize;
  return {
    path,
    totalBytes: s.blocks * s.bsize,
    usedBytes: used,
    availableBytes: available,
    usedPercent: used + available > 0 ? round1((used / (used + available)) * 100) : 0,
  };
}
