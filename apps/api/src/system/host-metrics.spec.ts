import { parseCgroupLimit, parseMemAvailable, readDiskUsage, readHostMetrics, type HostReader } from './host-metrics.js';

const MEMINFO = `MemTotal:       16303704 kB
MemFree:          812344 kB
MemAvailable:   10485760 kB
Buffers:          123456 kB
`;

function reader(files: Record<string, string>, fs = { bsize: 4096, blocks: 1_000, bfree: 300, bavail: 250 }): HostReader {
  return {
    readFile: (path) => (path in files ? Promise.resolve(files[path]!) : Promise.reject(new Error('ENOENT'))),
    statfs: () => Promise.resolve(fs),
  };
}

describe('host metrics parsing', () => {
  it('reads MemAvailable (not MemFree) in bytes', () => {
    expect(parseMemAvailable(MEMINFO)).toBe(10_485_760 * 1024);
    expect(parseMemAvailable('MemTotal: 1 kB')).toBeNull();
    expect(parseMemAvailable(null)).toBeNull();
  });

  it('reads the cgroup v2 memory limit, "max" meaning unlimited', () => {
    expect(parseCgroupLimit('536870912\n')).toBe(536_870_912);
    expect(parseCgroupLimit('max\n')).toBeNull();
    expect(parseCgroupLimit('garbage')).toBeNull();
    expect(parseCgroupLimit(null)).toBeNull();
  });

  it('computes disk usage like df (used / (used + available))', async () => {
    const usage = await readDiskUsage('/', reader({}));

    expect(usage).toEqual({
      path: '/',
      totalBytes: 1_000 * 4096,
      usedBytes: 700 * 4096,
      availableBytes: 250 * 4096,
      usedPercent: 73.7,
    });
  });

  it('uses /proc/meminfo and the cgroup limit when present, and falls back otherwise', async () => {
    const withFiles = await readHostMetrics(reader({ '/proc/meminfo': MEMINFO, '/sys/fs/cgroup/memory.max': '1073741824' }));
    expect(withFiles.memory.availableBytes).toBe(10_485_760 * 1024);
    expect(withFiles.api.memoryLimitBytes).toBe(1_073_741_824);
    expect(withFiles.api.usedPercentOfLimit).toBeGreaterThan(0);

    const without = await readHostMetrics(reader({}));
    expect(without.memory.availableBytes).toBeGreaterThan(0);
    expect(without.api).toMatchObject({ memoryLimitBytes: null, usedPercentOfLimit: null });
    expect(without.cpu.cores).toBeGreaterThan(0);
  });
});
