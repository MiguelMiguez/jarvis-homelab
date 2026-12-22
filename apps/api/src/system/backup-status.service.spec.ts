import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfigService } from '../config/app-config.service.js';
import {
  BACKUP_STATUS_MAX_BYTES,
  BackupStatusService,
  backupStatusForRole,
  nodeBoundedFileReader,
  parseBackupStatus,
  type BoundedFileReader,
} from './backup-status.service.js';

// Exactly what jarvis-backup.sh.j2 writes (printf, one line).
const HOST_FILE = '{"status":"ok","last_success_utc":"2026-12-21T06:00:42Z","repository":"/srv/backup/restic","snapshot_count":14}\n';
const NOW = new Date('2026-12-21T16:00:42Z');

describe('parseBackupStatus', () => {
  it('parses the file written by the host backup script', () => {
    expect(parseBackupStatus(HOST_FILE)).toEqual({
      status: 'ok',
      lastSuccessAt: '2026-12-21T06:00:42.000Z',
      repository: '/srv/backup/restic',
      snapshotCount: 14,
    });
  });

  it('keeps only whitelisted fields', () => {
    const raw = HOST_FILE.replace('{', '{"__proto__":{"polluted":true},"password":"hunter2","env":{"A":"b"},');
    const parsed = parseBackupStatus(raw);
    expect(Object.keys(parsed).sort()).toEqual(['lastSuccessAt', 'repository', 'snapshotCount', 'status']);
    expect(JSON.stringify(parsed)).not.toContain('hunter2');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects content that is not JSON', () => {
    expect(() => parseBackupStatus('status=ok')).toThrow('not valid JSON');
    expect(() => parseBackupStatus('')).toThrow('not valid JSON');
  });

  const valid = JSON.parse(HOST_FILE) as Record<string, unknown>;
  it.each([
    ['array', []],
    ['null', null],
    ['missing status', { ...valid, status: undefined }],
    ['status with markup', { ...valid, status: '<script>' }],
    ['status not a string', { ...valid, status: 1 }],
    ['timestamp without Z', { ...valid, last_success_utc: '2026-12-21T06:00:42' }],
    ['timestamp not a date', { ...valid, last_success_utc: '2026-13-45T99:00:00Z' }],
    ['relative repository', { ...valid, repository: 'restic' }],
    ['repository with ..', { ...valid, repository: '/srv/../etc' }],
    ['repository with spaces', { ...valid, repository: '/srv/backup/a b' }],
    ['repository too long', { ...valid, repository: `/${'a'.repeat(300)}` }],
    ['negative snapshot count', { ...valid, snapshot_count: -1 }],
    ['fractional snapshot count', { ...valid, snapshot_count: 1.5 }],
    ['snapshot count as string', { ...valid, snapshot_count: '14' }],
  ])('rejects %s', (_label, json) => {
    expect(() => parseBackupStatus(JSON.stringify(json))).toThrow('unexpected format');
  });
});

describe('nodeBoundedFileReader', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'jarvis-backup-status-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads a small file', async () => {
    const path = join(dir, 'ok.json');
    await writeFile(path, HOST_FILE);
    await expect(nodeBoundedFileReader.read(path, BACKUP_STATUS_MAX_BYTES)).resolves.toBe(HOST_FILE);
  });

  it('refuses files over the limit without returning their content', async () => {
    const path = join(dir, 'big.json');
    await writeFile(path, 'x'.repeat(BACKUP_STATUS_MAX_BYTES + 1));
    await expect(nodeBoundedFileReader.read(path, BACKUP_STATUS_MAX_BYTES)).rejects.toMatchObject({
      reason: 'backup status file is too large',
    });
  });

  it.skipIf(process.platform === 'win32')('refuses a symlink instead of following it (ELOOP)', async () => {
    const target = join(dir, 'target.json');
    const link = join(dir, 'link.json');
    await writeFile(target, HOST_FILE);
    await symlink(target, link);
    await expect(nodeBoundedFileReader.read(link, BACKUP_STATUS_MAX_BYTES)).rejects.toMatchObject({ code: 'ELOOP' });
  });

  it('fails on a missing file with the Node error code', async () => {
    await expect(nodeBoundedFileReader.read(join(dir, 'missing.json'), BACKUP_STATUS_MAX_BYTES)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});

describe('BackupStatusService', () => {
  const PATH = '/var/lib/jarvis/backup-status.json';

  function setup(read: BoundedFileReader['read']) {
    const reader = { read: vi.fn(read) };
    const service = new BackupStatusService({ backupStatusPath: PATH } as AppConfigService, reader);
    return { service, reader };
  }

  it('reads only the configured path, with the size limit, and adds age and staleness', async () => {
    const { service, reader } = setup(() => Promise.resolve(HOST_FILE));

    await expect(service.status(NOW)).resolves.toEqual({
      available: true,
      status: 'ok',
      lastSuccessAt: '2026-12-21T06:00:42.000Z',
      repository: '/srv/backup/restic',
      snapshotCount: 14,
      ageSeconds: 36_000,
      stale: false,
    });
    expect(reader.read).toHaveBeenCalledWith(PATH, BACKUP_STATUS_MAX_BYTES);
  });

  it('marks the backup as stale after 36 h and clamps future timestamps to age 0', async () => {
    const { service } = setup(() => Promise.resolve(HOST_FILE));

    await expect(service.status(new Date('2026-12-22T18:00:43Z'))).resolves.toMatchObject({ stale: true });
    await expect(service.status(new Date('2026-12-22T18:00:42Z'))).resolves.toMatchObject({ stale: false });
    await expect(service.status(new Date('2026-12-20T00:00:00Z'))).resolves.toMatchObject({ ageSeconds: 0, stale: false });
  });

  it.each([
    ['ENOENT', /not found/],
    ['EACCES', /not readable/],
    ['EISDIR', /not a regular file/],
    ['ELOOP', /not a regular file/],
    ['EIO', /could not be read/],
  ])('reports %s as unavailable without leaking the path or the error', async (code, reason) => {
    const error = Object.assign(new Error(`${code}: open '${PATH}'`), { code, stack: 'at secret (/app/dist/x.js:1:1)' });
    const { service } = setup(() => Promise.reject(error));

    const result = await service.status(NOW);

    expect(result).toEqual({ available: false, reason: expect.stringMatching(reason) });
    expect(JSON.stringify(result)).not.toContain(PATH);
    expect(JSON.stringify(result)).not.toContain('/app/dist');
  });

  it('reports invalid content as unavailable without echoing it', async () => {
    const { service } = setup(() => Promise.resolve('{"status":"ok","secret":"s3cr3t"'));

    const result = await service.status(NOW);

    expect(result).toEqual({ available: false, reason: 'backup status file is not valid JSON' });
    expect(JSON.stringify(result)).not.toContain('s3cr3t');
  });

  it('statusFor shows the repository path to admins only', async () => {
    const { service } = setup(() => Promise.resolve(HOST_FILE));

    await expect(service.statusFor('admin', NOW)).resolves.toMatchObject({ repository: '/srv/backup/restic', snapshotCount: 14 });
    const member = await service.statusFor('member', NOW);
    expect(member).toMatchObject({ available: true, repository: null, snapshotCount: 14, stale: false });
    expect(JSON.stringify(member)).not.toContain('/srv/backup');
  });
});

describe('backupStatusForRole', () => {
  it('leaves an unavailable status untouched for any role', () => {
    const unavailable = { available: false as const, reason: 'backup status file not found' };
    expect(backupStatusForRole(unavailable, 'member')).toEqual(unavailable);
  });
});
