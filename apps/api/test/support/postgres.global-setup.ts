import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { TestProject } from 'vitest/node';

const run = promisify(execFile);

// Same pinned image as infra/compose/core/compose.yaml.
const POSTGRES_IMAGE = 'pgvector/pgvector:0.8.1-pg17-trixie';
const READY_TIMEOUT_MS = 60_000;
const API_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PRISMA_CLI = join(API_ROOT, 'node_modules', 'prisma', 'build', 'index.js');

export interface TestDatabase {
  host: string;
  port: number;
  name: string;
  user: string;
  password: string;
}

declare module 'vitest' {
  export interface ProvidedContext {
    database: TestDatabase;
  }
}

/**
 * Starts a disposable PostgreSQL container (tmpfs, random loopback port, random password),
 * applies the real migrations with `prisma migrate deploy` and removes the container afterwards.
 * Nothing is dropped or truncated: the whole database disappears with the container.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const database: Omit<TestDatabase, 'port'> = {
    host: '127.0.0.1',
    name: 'jarvis_test',
    user: 'jarvis',
    password: randomBytes(18).toString('hex'),
  };

  const { stdout } = await run('docker', [
    'run',
    '--detach',
    '--rm',
    '--label',
    'jarvis.test=api-integration',
    '--env',
    `POSTGRES_USER=${database.user}`,
    '--env',
    `POSTGRES_DB=${database.name}`,
    '--env',
    `POSTGRES_PASSWORD=${database.password}`,
    '--tmpfs',
    '/var/lib/postgresql/data',
    '--publish',
    '127.0.0.1::5432',
    POSTGRES_IMAGE,
  ]);
  const containerId = stdout.trim();
  const teardown = async (): Promise<void> => {
    await run('docker', ['stop', containerId]).catch(() => undefined);
  };

  try {
    const port = await mappedPort(containerId);
    await waitUntilReady(containerId, database);
    const full: TestDatabase = { ...database, port };

    await run(process.execPath, [PRISMA_CLI, 'migrate', 'deploy'], {
      cwd: API_ROOT,
      env: { ...process.env, ...toEnv(full) },
    });

    project.provide('database', full);
    return teardown;
  } catch (error) {
    await teardown();
    throw error;
  }
}

export function toEnv(db: TestDatabase): Record<string, string> {
  return {
    DB_HOST: db.host,
    DB_PORT: String(db.port),
    DB_NAME: db.name,
    DB_USER: db.user,
    DB_PASSWORD: db.password,
  };
}

async function mappedPort(containerId: string): Promise<number> {
  const { stdout } = await run('docker', ['port', containerId, '5432/tcp']);
  const port = Number(stdout.trim().split(/\r?\n/)[0]?.split(':').pop());
  if (!Number.isInteger(port)) throw new Error(`Unexpected docker port output: ${stdout}`);
  return port;
}

async function waitUntilReady(
  containerId: string,
  db: Omit<TestDatabase, 'port'>,
): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      // TCP check on purpose: during init the entrypoint runs a temporary socket-only server.
      await run('docker', [
        'exec',
        containerId,
        'pg_isready',
        '--host',
        '127.0.0.1',
        '--username',
        db.user,
        '--dbname',
        db.name,
      ]);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`PostgreSQL test container not ready after ${READY_TIMEOUT_MS} ms`);
}
