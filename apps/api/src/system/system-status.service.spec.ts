import type { LlmRouter } from '../ai/llm-router.js';
import { OllamaProvider } from '../ai/providers/ollama.provider.js';
import type { AppConfigService } from '../config/app-config.service.js';
import type { ContainerSummary, DockerReadClient } from '../integrations/docker/docker-read-client.js';
import type { BackupStatus, BackupStatusService } from './backup-status.service.js';
import type { HardwareStatus, HardwareTelemetryService, SmartStatus } from './hardware-telemetry.service.js';
import type { HealthService } from './health.service.js';
import type { HostReader } from './host-metrics.js';
import { STATUS_CACHE_MS, SystemStatusService } from './system-status.service.js';

const container = (overrides: Partial<ContainerSummary>): ContainerSummary => ({
  name: 'jarvis-core-api-1',
  image: 'jarvis/api:0.1.0',
  state: 'running',
  health: 'healthy',
  status: 'Up',
  project: 'jarvis-core',
  service: 'api',
  ...overrides,
});

function setup({
  database = 'up' as 'up' | 'down',
  usedBlocks = 500,
  containers = [container({})] as ContainerSummary[] | Error,
  docker = true,
  ollamaUp = true,
  hostFails = false,
  backups = { available: false, reason: 'backup status file not found' } as BackupStatus,
  hardware = { available: false, reason: 'hardware telemetry file not found' } as HardwareStatus,
  smart = { available: false, reason: 'SMART status file not found' } as SmartStatus,
} = {}) {
  const ollama = new OllamaProvider({ baseUrl: 'http://127.0.0.1:1', defaultModel: 'm', maxConcurrency: 1 }, {
    firstTokenMs: 1,
    idleMs: 1,
    totalMs: 1,
  });
  vi.spyOn(ollama, 'listRunning').mockImplementation(() =>
    ollamaUp ? Promise.resolve([{ id: 'qwen2.5:7b', sizeBytes: 5e9, vramBytes: 5e9, expiresAt: null }]) : Promise.reject(new Error('down')),
  );
  const dockerClient: DockerReadClient = {
    listContainers: vi.fn(() => (containers instanceof Error ? Promise.reject(containers) : Promise.resolve(containers))),
    getContainerLogs: vi.fn(async (name: string) => ({ container: name, lines: [], truncated: false })),
  };
  const reader: HostReader = {
    readFile: () => (hostFails ? Promise.reject(new Error('x')) : Promise.resolve('MemAvailable: 1024 kB')),
    statfs: () => Promise.resolve({ bsize: 1, blocks: 1_000, bfree: 1_000 - usedBlocks, bavail: 1_000 - usedBlocks }),
  };
  const telemetry = {
    hardware: vi.fn(() => Promise.resolve(hardware)),
    smart: vi.fn(() => Promise.resolve(smart)),
  } as unknown as HardwareTelemetryService;
  const service = new SystemStatusService(
    { readiness: () => Promise.resolve({ status: database === 'up' ? 'ok' : 'unavailable', checks: { database } }) } as HealthService,
    { list: () => [ollama] } as unknown as LlmRouter,
    { systemDiskPaths: ['/'] } as AppConfigService,
    docker ? dockerClient : null,
    reader,
    { status: () => Promise.resolve(backups) } as BackupStatusService,
    telemetry,
  );
  return { service, dockerClient };
}

const sampleHardware = (overrides: Partial<Extract<HardwareStatus, { available: true }>> = {}): HardwareStatus => ({
  available: true,
  collectedAt: '2026-12-24T17:00:00.000Z',
  ageSeconds: 10,
  stale: false,
  host: {
    cpuUsagePercent: 12.5,
    swap: { totalBytes: 4_000_000_000, usedBytes: 0, freeBytes: 4_000_000_000, usedPercent: 0 },
  },
  disks: [
    { path: '/', label: 'system', mounted: true, fsType: 'ext4', totalBytes: 100, usedBytes: 40, availableBytes: 60, usedPercent: 40 },
    { path: '/srv/data', label: 'data', mounted: true, fsType: 'ext4', totalBytes: 1000, usedBytes: 250, availableBytes: 750, usedPercent: 25 },
  ],
  gpu: {
    available: true,
    name: 'NVIDIA GeForce RTX 2060',
    driverVersion: '580.95.05',
    temperatureC: 44,
    utilizationPercent: 10,
    memoryUtilizationPercent: 45,
    vramTotalBytes: 12_884_901_888,
    vramUsedBytes: 5_800_000_000,
    vramFreeBytes: 7_084_901_888,
    vramUsedPercent: 45.0,
    powerDrawWatts: 30.5,
    powerLimitWatts: 184.0,
    fanSpeedPercent: 30,
    pstate: 'P8',
    processes: [{ pid: 999, name: 'ollama', usedVramBytes: 5_500_000_000 }],
  },
  temperatures: {
    cpuC: 45.0,
    sensors: [{ chip: 'k10temp-pci-00c3', label: 'Tctl', currentC: 45.0, highC: 70.0, critC: 95.0 }],
  },
  ...overrides,
});

const sampleSmart = (overrides: Partial<Extract<SmartStatus, { available: true }>> = {}): SmartStatus => ({
  available: true,
  collectedAt: '2026-12-24T16:45:00.000Z',
  ageSeconds: 600,
  stale: false,
  disks: [
    {
      name: 'data',
      label: 'JARVIS_DATA',
      mountPoint: '/srv/data',
      byId: 'ata-ST1000LM048-2E7172_ZDEDMHS5',
      model: 'ST1000LM048-2E7172',
      serial: 'ZDEDMHS5',
      protocol: 'sata',
      powerMode: 'active',
      health: 'passed',
      temperatureC: 35,
      powerOnHours: 1000,
      wearPercent: null,
      reallocatedSectors: 0,
      pendingSectors: 0,
      mediaErrors: null,
    },
  ],
  ...overrides,
});

describe('SystemStatusService', () => {
  it('reports ok with every section available when everything is healthy (fallback without host telemetry)', async () => {
    const status = await setup().service.status();

    expect(status).toMatchObject({
      status: 'ok',
      warnings: [],
      host: { available: true },
      disks: { available: true, items: [{ path: '/', usedPercent: 50 }] },
      database: { available: true, state: 'up' },
      containers: { available: true, items: [{ name: 'jarvis-core-api-1' }] },
      ollama: { available: true, loadedModels: [{ id: 'qwen2.5:7b' }] },
      gpu: { available: false, reason: 'hardware telemetry file not found' },
      temperatures: { available: false, reason: 'hardware telemetry file not found' },
      smart: { available: false, reason: 'SMART status file not found' },
      backups: { available: false, reason: 'backup status file not found' },
    });
  });

  it('merges host hardware and SMART telemetry into status (multi-disk, GPU, temps, swap)', async () => {
    const { service } = setup({ hardware: sampleHardware(), smart: sampleSmart() });
    const status = await service.status();

    expect(status.status).toBe('ok');
    expect(status.warnings).toEqual([]);
    expect(status.host).toMatchObject({
      available: true,
      cpu: { usagePercent: 12.5, temperatureC: 45.0 },
      swap: { totalBytes: 4_000_000_000, usedPercent: 0 },
    });
    expect(status.disks).toMatchObject({
      available: true,
      items: [
        { path: '/', label: 'system', usedPercent: 40 },
        { path: '/srv/data', label: 'data', usedPercent: 25 },
      ],
    });
    expect(status.gpu).toMatchObject({
      available: true,
      name: 'NVIDIA GeForce RTX 2060',
      vramUsedPercent: 45.0,
    });
    expect(status.temperatures).toMatchObject({ available: true, cpuC: 45.0 });
    expect(status.smart).toMatchObject({ available: true, disks: [{ name: 'data', health: 'passed' }] });
  });

  const backup = (ageSeconds: number, stale: boolean): BackupStatus => ({
    available: true,
    status: 'ok',
    lastSuccessAt: '2026-12-20T06:00:00.000Z',
    repository: '/srv/backup/restic',
    snapshotCount: 10,
    ageSeconds,
    stale,
  });

  it('warns about a stale backup but not about a fresh or missing one', async () => {
    expect((await setup({ backups: backup(3_600, false) }).service.status()).warnings).toEqual([]);

    const stale = await setup({ backups: backup(50 * 3_600 + 59, true) }).service.status();
    expect(stale.status).toBe('degraded');
    expect(stale.warnings).toEqual(['Last successful backup was 50 h ago']);
    expect(stale.backups).toMatchObject({ available: true, stale: true, snapshotCount: 10 });
  });

  it('warns on high GPU/CPU/disk temperatures, unmounted disks, SMART failures, and stale collectors', async () => {
    const hw = sampleHardware({
      stale: true,
      ageSeconds: 240,
      disks: [
        { path: '/srv/data', label: 'data', mounted: false, fsType: null, totalBytes: 0, usedBytes: 0, availableBytes: 0, usedPercent: 0 },
      ],
      gpu: {
        available: true,
        name: 'NVIDIA GeForce RTX 2060',
        driverVersion: '580.95.05',
        temperatureC: 88,
        utilizationPercent: 99,
        memoryUtilizationPercent: 80,
        vramTotalBytes: 12_000,
        vramUsedBytes: 9_600,
        vramFreeBytes: 2_400,
        vramUsedPercent: 80,
        powerDrawWatts: 180,
        powerLimitWatts: 184,
        fanSpeedPercent: 100,
        pstate: 'P0',
        processes: [],
      },
      temperatures: { cpuC: 87.5, sensors: [] },
    });
    const smart = sampleSmart({
      stale: true,
      ageSeconds: 3 * 3_600,
      disks: [
        {
          name: 'data',
          label: 'JARVIS_DATA',
          mountPoint: '/srv/data',
          byId: 'ata-x',
          model: 'ST1000',
          serial: 'SER',
          protocol: 'sata',
          powerMode: 'active',
          health: 'failed',
          temperatureC: 58,
          powerOnHours: 100,
          wearPercent: null,
          reallocatedSectors: 5,
          pendingSectors: 1,
          mediaErrors: 2,
        },
      ],
    });

    const status = await setup({ hardware: hw, smart }).service.status();
    expect(status.status).toBe('degraded');
    expect(status.warnings).toEqual(
      expect.arrayContaining([
        'Disk /srv/data is not mounted',
        'GPU temperature is 88°C',
        'CPU temperature is 87.5°C',
        'Disk data SMART health FAILED',
        'Disk data has 1 pending SMART sector(s)',
        'Disk data has 2 SMART media error(s)',
        'Disk data has 5 reallocated SMART sectors',
        'Disk data temperature is 58°C',
        'SMART disk status is stale (3 h old)',
        'Host hardware telemetry is stale (240 s old)',
      ]),
    );
  });

  it('does not degrade on fewer than 5 historical reallocated SMART sectors when disk health passed', async () => {
    const smart = sampleSmart({
      disks: [
        {
          name: 'system',
          label: 'SYSTEM',
          mountPoint: '/',
          byId: 'ata-wdc',
          model: 'WDC WDS240G2G0B',
          serial: 'SER',
          protocol: 'sata',
          powerMode: 'active',
          health: 'passed',
          temperatureC: 28,
          powerOnHours: 19_897,
          wearPercent: 0,
          reallocatedSectors: 1,
          pendingSectors: null,
          mediaErrors: null,
        },
      ],
    });

    const status = await setup({ hardware: sampleHardware(), smart }).service.status();
    expect(status.status).toBe('ok');
    expect(status.warnings).toEqual([]);
  });

  it('statusFor hides backup repository and SMART serial/byId from non-admins, from the same cached data', async () => {
    const { service } = setup({ backups: backup(3_600, false), smart: sampleSmart() });

    const admin = await service.statusFor('admin');
    const member = await service.statusFor('member');

    expect(admin.backups).toMatchObject({ repository: '/srv/backup/restic' });
    expect(admin.smart).toMatchObject({ available: true, disks: [{ serial: 'ZDEDMHS5', byId: 'ata-ST1000LM048-2E7172_ZDEDMHS5' }] });
    expect(member.backups).toMatchObject({ available: true, repository: null, snapshotCount: 10 });
    expect(member.smart).toMatchObject({ available: true, disks: [{ serial: null, byId: null, health: 'passed' }] });
    expect(JSON.stringify(member)).not.toContain('/srv/backup');
    expect(JSON.stringify(member)).not.toContain('ZDEDMHS5');
    // Redaction must not leak back into the shared cache.
    expect((await service.status()).backups).toMatchObject({ repository: '/srv/backup/restic' });
    expect((await service.status()).smart).toMatchObject({ available: true, disks: [{ serial: 'ZDEDMHS5' }] });
  });

  it.each([
    ['database down', { database: 'down' as const }, 'Database is not reachable'],
    ['full disk', { usedBlocks: 950 }, 'Disk / is 95% full'],
    ['unhealthy container', { containers: [container({ health: 'unhealthy' })] }, 'Container jarvis-core-api-1 is unhealthy'],
    ['stopped JARVIS container', { containers: [container({ state: 'exited', health: 'none' })] }, 'Container jarvis-core-api-1 is exited'],
    ['Ollama down', { ollamaUp: false }, 'Ollama is not reachable'],
  ])('is degraded with a warning on %s', async (_label, options, warning) => {
    const status = await setup(options).service.status();

    expect(status.status).toBe('degraded');
    expect(status.warnings).toContain(warning);
  });

  it('does not warn about stopped containers outside the JARVIS stacks', async () => {
    const status = await setup({ containers: [container({ project: null, state: 'exited', health: 'none' })] }).service.status();
    expect(status.warnings).toEqual([]);
  });

  it('reports failing or unconfigured sources as unavailable without breaking the rest', async () => {
    const noDocker = await setup({ docker: false }).service.status();
    expect(noDocker.containers).toEqual({ available: false, reason: expect.stringContaining('DOCKER_PROXY_URL') });
    expect(noDocker.database).toMatchObject({ available: true });

    const failing = await setup({ containers: new Error('proxy 403') }).service.status();
    expect(failing.containers).toEqual({ available: false, reason: 'docker-socket-proxy unreachable' });
    expect(JSON.stringify(failing)).not.toContain('proxy 403');
  });

  it('caches the status for a few seconds', async () => {
    const { service, dockerClient } = setup();

    await service.status(1_000);
    await service.status(1_000 + STATUS_CACHE_MS - 1);
    expect(dockerClient.listContainers).toHaveBeenCalledTimes(1);

    await service.status(1_000 + STATUS_CACHE_MS);
    expect(dockerClient.listContainers).toHaveBeenCalledTimes(2);
  });
});
