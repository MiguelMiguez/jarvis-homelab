import type { LlmRouter } from '../ai/llm-router.js';
import { OllamaProvider } from '../ai/providers/ollama.provider.js';
import type { AppConfigService } from '../config/app-config.service.js';
import type { ContainerSummary, DockerReadClient } from '../integrations/docker/docker-read-client.js';
import type { BackupStatus, BackupStatusService } from './backup-status.service.js';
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
  };
  const reader: HostReader = {
    readFile: () => (hostFails ? Promise.reject(new Error('x')) : Promise.resolve('MemAvailable: 1024 kB')),
    statfs: () => Promise.resolve({ bsize: 1, blocks: 1_000, bfree: 1_000 - usedBlocks, bavail: 1_000 - usedBlocks }),
  };
  const service = new SystemStatusService(
    { readiness: () => Promise.resolve({ status: database === 'up' ? 'ok' : 'unavailable', checks: { database } }) } as HealthService,
    { list: () => [ollama] } as unknown as LlmRouter,
    { systemDiskPaths: ['/'] } as AppConfigService,
    docker ? dockerClient : null,
    reader,
    { status: () => Promise.resolve(backups) } as BackupStatusService,
  );
  return { service, dockerClient };
}

describe('SystemStatusService', () => {
  it('reports ok with every section available when everything is healthy', async () => {
    const status = await setup().service.status();

    expect(status).toMatchObject({
      status: 'ok',
      warnings: [],
      host: { available: true },
      disks: { available: true, items: [{ path: '/', usedPercent: 50 }] },
      database: { available: true, state: 'up' },
      containers: { available: true, items: [{ name: 'jarvis-core-api-1' }] },
      ollama: { available: true, loadedModels: [{ id: 'qwen2.5:7b' }] },
      gpu: { available: false, reason: expect.stringContaining('nvidia-smi') },
      backups: { available: false, reason: 'backup status file not found' },
    });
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

  it('statusFor hides the backup repository path from non-admins, from the same cached data', async () => {
    const { service } = setup({ backups: backup(3_600, false) });

    const admin = await service.statusFor('admin');
    const member = await service.statusFor('member');

    expect(admin.backups).toMatchObject({ repository: '/srv/backup/restic' });
    expect(member.backups).toMatchObject({ available: true, repository: null, snapshotCount: 10 });
    expect(JSON.stringify(member)).not.toContain('/srv/backup');
    // Redaction must not leak back into the shared cache.
    expect((await service.status()).backups).toMatchObject({ repository: '/srv/backup/restic' });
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
