import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { UsageService, currentMonth } from '../src/ai/usage.service.js';
import { AppModule } from '../src/app.module.js';
import { UsersService } from '../src/auth/users.service.js';
import { configureApp } from '../src/bootstrap/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';

const PASSWORD = 'correct horse battery staple';

describe('AI usage and providers (integration, PostgreSQL)', () => {
  let app: INestApplication;
  let usage: UsageService;
  let prisma: PrismaService;
  let adminCookie: string;
  let memberCookie: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    usage = app.get(UsageService);
    prisma = app.get(PrismaService);
    const users = app.get(UsersService);

    const loginAs = async (role: 'admin' | 'member') => {
      const username = `u${randomUUID().slice(0, 8)}`;
      await users.create({ username, displayName: username, password: PASSWORD, role });
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Jarvis-CSRF', '1')
        .send({ username, password: PASSWORD })
        .expect(200);
      return (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    };
    adminCookie = await loginAs('admin');
    memberCookie = await loginAs('member');
  });

  afterAll(async () => {
    await app.close();
  });

  it('records usage rows and aggregates them per provider/model for the month', async () => {
    const provider = `p${randomUUID().slice(0, 8)}`;
    const base = { provider, locality: 'cloud' as const, model: 'm1', latencyMs: 100 };
    await usage.record({ ...base, usage: { promptTokens: 100, completionTokens: 50 }, costUsd: 0.0015, outcome: 'success' });
    await usage.record({ ...base, usage: { promptTokens: 10, completionTokens: 0 }, costUsd: 0.000123, outcome: 'error', errorCode: 'timeout', latencyMs: 300 });

    const rows = (await usage.summary(currentMonth())).filter((r) => r.provider === provider);
    expect(rows).toEqual([
      {
        provider,
        model: 'm1',
        requests: 2,
        errors: 1,
        promptTokens: 110,
        completionTokens: 50,
        costUsd: 0.001623,
        avgLatencyMs: 200,
      },
    ]);
    await expect(usage.monthToDateCostUsd(provider)).resolves.toBeCloseTo(0.001623, 6);
    // Rows from previous months do not count against the current budget.
    await prisma.llmUsage.create({
      data: { ...base, createdAt: new Date(Date.UTC(2020, 0, 15)), costUsd: '99', latencyMs: 1, outcome: 'success' },
    });
    await expect(usage.monthToDateCostUsd(provider)).resolves.toBeCloseTo(0.001623, 6);
  });

  it('GET /api/v1/ai/providers lists only enabled providers, without secrets', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/ai/providers').set('Cookie', memberCookie).expect(200);

    expect(res.body).toEqual([
      {
        id: 'ollama',
        locality: 'local',
        isDefault: true,
        defaultModel: 'qwen2.5:7b',
        capabilities: { streaming: true, tools: true, vision: false },
        maxConcurrency: 1,
        monthlyBudgetUsd: null,
      },
    ]);
  });

  it('GET /api/v1/ai/providers/:id/models maps provider errors to a stable code', async () => {
    // No Ollama in this environment: OLLAMA_BASE_URL points to a closed port.
    const res = await request(app.getHttpServer())
      .get('/api/v1/ai/providers/ollama/models')
      .set('Cookie', memberCookie)
      .expect(503);
    expect(res.body).toMatchObject({ code: 'unavailable', retryable: true });

    await request(app.getHttpServer()).get('/api/v1/ai/providers/openai/models').set('Cookie', memberCookie).expect(400);
    await request(app.getHttpServer()).get('/api/v1/ai/providers/BAD!/models').set('Cookie', memberCookie).expect(400);
  });

  it('GET /api/v1/ai/usage is admin-only and validates the month', async () => {
    await request(app.getHttpServer()).get('/api/v1/ai/usage').set('Cookie', memberCookie).expect(403);
    const res = await request(app.getHttpServer()).get('/api/v1/ai/usage').set('Cookie', adminCookie).expect(200);
    expect(res.body).toMatchObject({ month: currentMonth(), rows: expect.any(Array), budgets: [] });
    await request(app.getHttpServer()).get('/api/v1/ai/usage?month=2026-13').set('Cookie', adminCookie).expect(400);
  });

  it('GET /api/v1/ai/usage/timeseries aggregates per UTC bucket, provider and model', async () => {
    const provider = `p${randomUUID().slice(0, 8)}`;
    const row = (createdAt: string, model: string, costUsd: string, latencyMs: number, outcome: 'success' | 'error') => ({
      provider,
      locality: 'cloud',
      model,
      createdAt: new Date(createdAt),
      promptTokens: 100,
      completionTokens: 10,
      costUsd,
      latencyMs,
      outcome,
    });
    await prisma.llmUsage.createMany({
      data: [
        row('2026-03-10T01:00:00Z', 'm1', '0.001', 100, 'success'),
        row('2026-03-10T23:59:59Z', 'm1', '0.000623', 300, 'error'),
        row('2026-03-10T12:00:00Z', 'm2', '0.5', 50, 'success'),
        row('2026-03-11T00:00:00Z', 'm1', '0.002', 10, 'success'),
        row('2026-03-12T00:00:00Z', 'm1', '9', 10, 'success'), // outside: `to` is exclusive
      ],
    });
    const url = `/api/v1/ai/usage/timeseries?from=2026-03-10&to=2026-03-12&provider=${provider}`;

    await request(app.getHttpServer()).get(url).set('Cookie', memberCookie).expect(403);
    const res = await request(app.getHttpServer()).get(url).set('Cookie', adminCookie).expect(200);

    const point = { provider, promptTokens: 100, completionTokens: 10 };
    expect(res.body).toEqual({
      from: '2026-03-10T00:00:00.000Z',
      to: '2026-03-12T00:00:00.000Z',
      granularity: 'day',
      points: [
        { ...point, bucket: '2026-03-10T00:00:00.000Z', model: 'm1', requests: 2, promptTokens: 200, completionTokens: 20, costUsd: 0.001623, avgLatencyMs: 200, errorCount: 1 },
        { ...point, bucket: '2026-03-10T00:00:00.000Z', model: 'm2', requests: 1, costUsd: 0.5, avgLatencyMs: 50, errorCount: 0 },
        { ...point, bucket: '2026-03-11T00:00:00.000Z', model: 'm1', requests: 1, costUsd: 0.002, avgLatencyMs: 10, errorCount: 0 },
      ],
    });

    const hourly = await request(app.getHttpServer())
      .get(`/api/v1/ai/usage/timeseries?from=2026-03-10&to=2026-03-11&granularity=hour&provider=${provider}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(hourly.body.points.map((p: { bucket: string }) => p.bucket)).toEqual([
      '2026-03-10T01:00:00.000Z',
      '2026-03-10T12:00:00.000Z',
      '2026-03-10T23:00:00.000Z',
    ]);

    for (const bad of ['from=2026-03-12&to=2026-03-10', 'from=2024-01-01&to=2026-03-10', 'granularity=hour&from=2026-03-01&to=2026-03-10', 'granularity=week', 'provider=BAD!']) {
      await request(app.getHttpServer()).get(`/api/v1/ai/usage/timeseries?${bad}`).set('Cookie', adminCookie).expect(400);
    }
  });
});
