import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import type { UserRole } from '../generated/prisma/client.js';

/** The host writes ~150 bytes; anything bigger is not the file we expect. */
export const BACKUP_STATUS_MAX_BYTES = 4_096;
/** Daily timer (03:00) plus slack: older than this, the last runs failed or did not run. */
export const BACKUP_STALE_AFTER_HOURS = 36;

/** Whitelisted fields of the host file (infra/ansible/roles/backup/templates/jarvis-backup.sh.j2). */
export interface BackupStatusFields {
  /** As written by the host. The script only writes after a successful run ("ok"). */
  status: string;
  lastSuccessAt: string;
  repository: string;
  snapshotCount: number;
}

export type BackupStatus =
  | ({ available: true } & BackupStatusFields & { ageSeconds: number; stale: boolean })
  | { available: false; reason: string };

/** What a client sees: the host repository path is admin-only (null for other roles). */
export type BackupStatusView =
  | ({ available: true } & Omit<BackupStatusFields, 'repository'> & {
        repository: string | null;
        ageSeconds: number;
        stale: boolean;
      })
  | { available: false; reason: string };

export function backupStatusForRole(status: BackupStatus, role: UserRole): BackupStatusView {
  if (!status.available || role === 'admin') return status;
  return { ...status, repository: null };
}

/** Size-limited, read-only file access, injectable for tests. */
export interface BoundedFileReader {
  read(path: string, maxBytes: number): Promise<string>;
}

export const BACKUP_FILE_READER = Symbol('BACKUP_FILE_READER');

/** Failure with a reason that is safe to return to clients (no paths, contents or stacks). */
export class BackupStatusError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'BackupStatusError';
  }
}

export const nodeBoundedFileReader: BoundedFileReader = {
  async read(path, maxBytes) {
    // O_NONBLOCK: opening a FIFO must not hang a libuv thread. O_NOFOLLOW: a symlink planted in the
    // mounted directory would resolve inside the container (e.g. /proc/self/environ); refuse it (ELOOP).
    // Both flags are undefined on Windows.
    const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new BackupStatusError('backup status path is not a regular file');
      if (stat.size > maxBytes) throw new BackupStatusError('backup status file is too large');
      const buffer = Buffer.alloc(maxBytes + 1);
      const { bytesRead } = await handle.read(buffer, 0, maxBytes + 1, 0);
      if (bytesRead > maxBytes) throw new BackupStatusError('backup status file is too large');
      return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  },
};

const STATUS_PATTERN = /^[a-z][a-z_]{0,31}$/;
const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const REPOSITORY_PATTERN = /^(\/[A-Za-z0-9._-]+)+$/;
const REPOSITORY_MAX_LENGTH = 256;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Parses the host JSON and keeps only the expected fields, each validated. Unknown fields are
 * dropped; a missing or malformed field makes the whole file invalid (data is never guessed).
 */
export function parseBackupStatus(raw: string): BackupStatusFields {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new BackupStatusError('backup status file is not valid JSON');
  }
  const invalid = new BackupStatusError('backup status file has an unexpected format');
  if (!isRecord(json)) throw invalid;
  const { status, last_success_utc: lastSuccess, repository, snapshot_count: snapshotCount } = json;

  if (typeof status !== 'string' || !STATUS_PATTERN.test(status)) throw invalid;
  if (typeof lastSuccess !== 'string' || !UTC_TIMESTAMP_PATTERN.test(lastSuccess)) throw invalid;
  const lastSuccessMs = Date.parse(lastSuccess);
  if (Number.isNaN(lastSuccessMs)) throw invalid;
  if (
    typeof repository !== 'string' ||
    repository.length > REPOSITORY_MAX_LENGTH ||
    !REPOSITORY_PATTERN.test(repository) ||
    repository.split('/').some((segment) => segment === '.' || segment === '..')
  ) {
    throw invalid;
  }
  if (typeof snapshotCount !== 'number' || !Number.isSafeInteger(snapshotCount) || snapshotCount < 0) throw invalid;

  return { status, lastSuccessAt: new Date(lastSuccessMs).toISOString(), repository, snapshotCount };
}

/** Maps any read failure to a client-safe reason (Node errors carry absolute paths). */
function readFailureReason(error: unknown): string {
  if (error instanceof BackupStatusError) return error.reason;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case 'ENOENT':
      return 'backup status file not found (backup role not applied, no successful run yet, or BACKUP_STATUS_PATH not mounted)';
    case 'EACCES':
    case 'EPERM':
      return 'backup status file is not readable by the API';
    case 'EISDIR':
    case 'ELOOP':
      return 'backup status path is not a regular file';
    default:
      return 'backup status file could not be read';
  }
}

/**
 * Read-only view of the host backups (L0). The file is written by the host (restic + systemd,
 * ADR-0011) and its path comes only from configuration (BACKUP_STATUS_PATH), never from a request.
 * Never throws: failures are reported as `{ available: false, reason }`.
 */
@Injectable()
export class BackupStatusService {
  private readonly logger = new Logger(BackupStatusService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(BACKUP_FILE_READER) private readonly reader: BoundedFileReader,
  ) {}

  async status(now = new Date()): Promise<BackupStatus> {
    let fields: BackupStatusFields;
    try {
      fields = parseBackupStatus(await this.reader.read(this.config.backupStatusPath, BACKUP_STATUS_MAX_BYTES));
    } catch (error) {
      const reason = readFailureReason(error);
      if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') this.logger.warn(`Backup status unavailable: ${reason}`);
      return { available: false, reason };
    }
    // A timestamp in the future (clock skew) counts as "just now", not as a negative age.
    const ageSeconds = Math.max(0, Math.floor((now.getTime() - Date.parse(fields.lastSuccessAt)) / 1000));
    return { available: true, ...fields, ageSeconds, stale: ageSeconds > BACKUP_STALE_AFTER_HOURS * 3600 };
  }

  /** Client-facing status, redacted for the caller's role. */
  async statusFor(role: UserRole, now = new Date()): Promise<BackupStatusView> {
    return backupStatusForRole(await this.status(now), role);
  }
}

export const backupFileReaderProvider = { provide: BACKUP_FILE_READER, useValue: nodeBoundedFileReader };
