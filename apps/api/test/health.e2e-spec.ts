import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap/configure-app.js';
import { AppConfigService } from '../src/config/app-config.service.js';

async function createApp(overrides: Partial<AppConfigService> = {}): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  if (Object.keys(overrides).length > 0) {
    const config = app.get(AppConfigService);
    for (const [key, value] of Object.entries(overrides)) {
      Object.defineProperty(config, key, { get: () => value });
    }
  }
  configureApp(app);
  await app.init();
  return app;
}

describe('System health (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/health answers 200 without authentication', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);

    expect(res.body).toEqual({ status: 'ok', uptimeSeconds: expect.any(Number) });
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('assigns a server-generated X-Request-Id and ignores the client-provided one', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/health')
      .set('X-Request-Id', 'forged-id')
      .expect(200);

    expect(res.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('exposes the OpenAPI contract with the health endpoint', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(200);

    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.paths).toHaveProperty('/api/health');
  });

  it('documents the chat generation endpoints and status fields (ADR-0025)', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(200);
    const { paths, components } = res.body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
      components: { schemas: Record<string, { properties: Record<string, unknown> }> };
    };

    expect(Object.keys(paths['/api/v1/conversations/{id}/generation/stream']!.get!.responses)).toEqual(
      expect.arrayContaining(['200', '204', '404']),
    );
    expect(Object.keys(paths['/api/v1/conversations/{id}/generation/cancel']!.post!.responses)).toEqual(
      expect.arrayContaining(['200', '204', '404']),
    );
    expect(components.schemas.MessageDto!.properties).toHaveProperty('status');
    expect(components.schemas.MessageDto!.properties).toHaveProperty('errorCode');
    expect(components.schemas.ConversationDto!.properties).toHaveProperty('activeGeneration');
    expect(components.schemas.ConversationListItemDto!.properties).toHaveProperty('lastAssistantStatus');
    expect(components.schemas.GenerationCancelResultDto!.properties).toHaveProperty('status');
  });

  it('describes the system status sections and the new endpoints with concrete schemas', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(200);
    const { paths, components } = res.body as {
      paths: Record<string, unknown>;
      components: { schemas: Record<string, { properties: Record<string, Record<string, unknown>>; required?: string[] }> };
    };
    const schemas = components.schemas;
    const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

    expect(paths).toHaveProperty(['/api/v1/system/backups', 'get']);
    expect(paths).toHaveProperty(['/api/v1/ai/usage/timeseries', 'get']);
    expect(schemas.SystemStatusDto!.properties).toMatchObject({
      host: ref('HostSectionDto'),
      disks: ref('DisksSectionDto'),
      database: ref('DatabaseSectionDto'),
      containers: ref('ContainersSectionDto'),
      ollama: ref('OllamaSectionDto'),
      gpu: ref('GpuSectionDto'),
      backups: { allOf: [ref('BackupStatusDto')] },
    });
    for (const section of ['HostSectionDto', 'DisksSectionDto', 'DatabaseSectionDto', 'ContainersSectionDto', 'OllamaSectionDto', 'GpuSectionDto', 'BackupStatusDto']) {
      expect(schemas[section]!.required).toEqual(['available']);
      expect(schemas[section]!.properties).toHaveProperty('reason');
    }
    expect(schemas.ApiProcessMemoryDto!.properties.memoryLimitBytes).toMatchObject({ type: 'number', nullable: true });
    // Admin-only field: optional and nullable (null for non-admin roles).
    expect(schemas.BackupStatusDto!.properties.repository).toMatchObject({ type: 'string', nullable: true });
    expect(schemas.ContainerSummaryDto!.properties.health).toMatchObject({ enum: ['healthy', 'unhealthy', 'starting', 'none'] });
    expect(schemas.UsageTimeseriesDto!.properties.points).toMatchObject({ type: 'array', items: ref('UsageTimeseriesPointDto') });
  });

  it('answers 404 for unknown routes', async () => {
    await request(app.getHttpServer()).get('/api/v1/does-not-exist').expect(404);
  });

  it('GET /api/health/ready answers 503 when PostgreSQL is unreachable, while liveness stays 200', async () => {
    const res = await request(app.getHttpServer()).get('/api/health/ready').expect(503);

    expect(res.body).toEqual({ status: 'unavailable', checks: { database: 'down' } });
    await request(app.getHttpServer()).get('/api/health').expect(200);
  });

  describe('auth boundary (no database needed)', () => {
    it.each(['/api/v1/auth/me', '/api/v1/audit'])('GET %s without a session answers 401', async (path) => {
      await request(app.getHttpServer()).get(path).expect(401);
    });

    it('rejects a malformed session cookie with 401 before touching the database', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', 'jarvis_session=not-a-token')
        .expect(401);
    });

    it('rejects state-changing requests without the CSRF header (403), even on public routes', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ username: 'miguel', password: 'x' })
        .expect(403);
    });

    it.each([
      [{ username: 'miguel' }],
      [{ username: 'miguel', password: 'x'.repeat(257) }],
      [{ username: 'miguel', password: 'x', role: 'admin' }],
    ])('validates the login body %o (400)', async (body) => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Jarvis-CSRF', '1')
        .send(body)
        .expect(400);
    });
  });
});

describe('OpenAPI disabled (e2e)', () => {
  it('does not serve the OpenAPI document when swaggerEnabled is false', async () => {
    const app = await createApp({ swaggerEnabled: false });
    try {
      await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(404);
      await request(app.getHttpServer()).get('/api/health').expect(200);
    } finally {
      await app.close();
    }
  });
});
