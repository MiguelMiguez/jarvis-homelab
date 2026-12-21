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
