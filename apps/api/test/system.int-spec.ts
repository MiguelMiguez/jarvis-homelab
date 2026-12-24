import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { startFakeServer, type FakeServer } from '../src/ai/testing/fake-http.test-helper.js';
import { AppModule } from '../src/app.module.js';
import { UsersService } from '../src/auth/users.service.js';
import { configureApp } from '../src/bootstrap/configure-app.js';
import { DOCKER_READ_CLIENT } from '../src/integrations/docker/docker-read-client.js';
import { DockerSocketProxyClient } from '../src/integrations/docker/docker-socket-proxy.client.js';
import { BACKUP_FILE_READER, type BoundedFileReader } from '../src/system/backup-status.service.js';

const PASSWORD = 'correct horse battery staple';
const CSRF = { 'X-Jarvis-CSRF': '1' };

describe('System status (integration, PostgreSQL + fake docker-socket-proxy)', () => {
  let app: INestApplication;
  let proxy: FakeServer;
  let cookie: string;

  beforeAll(async () => {
    proxy = await startFakeServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            Names: ['/jarvis-core-postgres-1'],
            Image: 'postgres:17.12-trixie',
            State: 'running',
            Status: 'Up 1 hour (healthy)',
            Labels: { 'com.docker.compose.project': 'jarvis-core', 'com.docker.compose.service': 'postgres' },
          },
          {
            Names: ['/jarvis-home-homeassistant-1'],
            Image: 'ghcr.io/home-assistant/home-assistant:2026.12.1',
            State: 'running',
            Status: 'Up 1 hour (unhealthy)',
            Labels: { 'com.docker.compose.project': 'jarvis-home' },
          },
        ]),
      );
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DOCKER_READ_CLIENT)
      .useValue(new DockerSocketProxyClient(proxy.url))
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();

    const username = `u${randomUUID().slice(0, 8)}`;
    await app.get(UsersService).create({ username, displayName: username, password: PASSWORD, role: 'member' });
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').set(CSRF).send({ username, password: PASSWORD }).expect(200);
    cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  });

  afterAll(async () => {
    await app.close();
    await proxy.close();
  });

  it('requires a session', async () => {
    await request(app.getHttpServer()).get('/api/v1/system/status').expect(401);
    await request(app.getHttpServer()).get('/api/v1/system/hardware').expect(401);
    await request(app.getHttpServer()).get('/api/v1/system/backups').expect(401);
  });

  it('GET /api/v1/system/hardware reports missing host files as unavailable, without paths', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/system/hardware').set('Cookie', cookie).expect(200);

    expect(res.body).toMatchObject({
      checkedAt: expect.any(String),
      hardware: { available: false, reason: expect.stringContaining('not found') },
      smart: { available: false, reason: expect.stringContaining('not found') },
    });
    expect(JSON.stringify(res.body)).not.toContain('/var/lib/jarvis');
  });

  it('GET /api/v1/system/backups reports a missing host file as unavailable, without the path', async () => {
    // BACKUP_STATUS_PATH keeps its default: the file does not exist where tests run.
    const res = await request(app.getHttpServer()).get('/api/v1/system/backups').set('Cookie', cookie).expect(200);

    expect(res.body).toEqual({ available: false, reason: expect.stringContaining('not found') });
    expect(JSON.stringify(res.body)).not.toContain('/var/lib/jarvis');
  });

  it('GET /api/v1/system/status aggregates real host data, database, containers and reports what is unavailable', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/system/status').set('Cookie', cookie).expect(200);

    expect(res.body).toMatchObject({
      status: 'degraded',
      host: { available: true, cpu: { cores: expect.any(Number) }, memory: { totalBytes: expect.any(Number) } },
      disks: { available: true, items: [{ path: '/', totalBytes: expect.any(Number) }] },
      database: { available: true, state: 'up' },
      containers: { available: true, items: [{ name: 'jarvis-core-postgres-1', health: 'healthy' }, { health: 'unhealthy' }] },
      // OLLAMA_BASE_URL points to a closed port in integration tests.
      ollama: { available: false, reason: 'Ollama unreachable' },
      gpu: { available: false },
      backups: { available: false },
    });
    expect(res.body.warnings).toEqual(['Container jarvis-home-homeassistant-1 is unhealthy', 'Ollama is not reachable']);
    expect(proxy.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  it('homelab.status tool returns the same data (L0, any role)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/tools/homelab.status/invoke')
      .set(CSRF)
      .set('Cookie', cookie)
      .send({})
      .expect(200);

    expect(res.body).toMatchObject({ status: 'succeeded', result: { status: 'degraded', database: { state: 'up' } } });
  });
});

describe('System backups repository visibility by role (integration, PostgreSQL)', () => {
  const HOST_FILE = '{"status":"ok","last_success_utc":"2026-12-21T06:00:42Z","repository":"/srv/backup/restic","snapshot_count":14}\n';
  let app: INestApplication;
  const cookies: Record<'admin' | 'member', string> = { admin: '', member: '' };

  beforeAll(async () => {
    const reader: BoundedFileReader = { read: () => Promise.resolve(HOST_FILE) };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(BACKUP_FILE_READER)
      .useValue(reader)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();

    for (const role of ['admin', 'member'] as const) {
      const username = `${role[0]}${randomUUID().slice(0, 8)}`;
      await app.get(UsersService).create({ username, displayName: username, password: PASSWORD, role });
      const res = await request(app.getHttpServer()).post('/api/v1/auth/login').set(CSRF).send({ username, password: PASSWORD }).expect(200);
      cookies[role] = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /system/backups and /system/status show the repository path to admins', async () => {
    const backups = await request(app.getHttpServer()).get('/api/v1/system/backups').set('Cookie', cookies.admin).expect(200);
    const status = await request(app.getHttpServer()).get('/api/v1/system/status').set('Cookie', cookies.admin).expect(200);

    expect(backups.body).toMatchObject({ available: true, repository: '/srv/backup/restic', snapshotCount: 14 });
    expect(status.body.backups).toMatchObject({ available: true, repository: '/srv/backup/restic' });
  });

  it('members get repository: null everywhere (endpoints and homelab.status tool)', async () => {
    const backups = await request(app.getHttpServer()).get('/api/v1/system/backups').set('Cookie', cookies.member).expect(200);
    const status = await request(app.getHttpServer()).get('/api/v1/system/status').set('Cookie', cookies.member).expect(200);
    const tool = await request(app.getHttpServer())
      .post('/api/v1/tools/homelab.status/invoke')
      .set(CSRF)
      .set('Cookie', cookies.member)
      .send({})
      .expect(200);

    expect(backups.body).toMatchObject({ available: true, repository: null, snapshotCount: 14, stale: expect.any(Boolean) });
    expect(status.body.backups).toMatchObject({ available: true, repository: null, snapshotCount: 14 });
    expect(tool.body).toMatchObject({ status: 'succeeded', result: { backups: { available: true, repository: null } } });
    for (const body of [backups.body, status.body, tool.body]) expect(JSON.stringify(body)).not.toContain('/srv/backup');
  });
});
