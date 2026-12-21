import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsIn } from 'class-validator';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { UsersService } from '../src/auth/users.service.js';
import { configureApp } from '../src/bootstrap/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { TOOL_DEFINITIONS, type ToolDefinition } from '../src/tools/tool.types.js';

const PASSWORD = 'correct horse battery staple';
const CSRF = { 'X-Jarvis-CSRF': '1' };

class RestartArgs {
  @IsIn(['homeassistant', 'jellyfin'])
  container: string;
}

const executions: string[] = [];

const RESTART: ToolDefinition<RestartArgs> = {
  id: 'test.restart',
  description: 'Restart a container from a fixed list (test double)',
  category: 'write',
  riskLevel: 'L2',
  requiredRoles: ['admin'],
  parameters: {
    type: 'object',
    properties: { container: { type: 'string', enum: ['homeassistant', 'jellyfin'] } },
    required: ['container'],
    additionalProperties: false,
  },
  argsType: RestartArgs,
  execute: (args) => {
    executions.push(args.container);
    return Promise.resolve({ restarted: args.container });
  },
};

describe('Approvals (integration, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TOOL_DEFINITIONS)
      .useValue([RESTART])
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  async function login(role: 'admin' | 'member' = 'admin'): Promise<{ cookie: string; id: string }> {
    const username = `u${randomUUID().slice(0, 8)}`;
    const user = await app.get(UsersService).create({ username, displayName: username, password: PASSWORD, role });
    const res = await http().post('/api/v1/auth/login').set(CSRF).send({ username, password: PASSWORD }).expect(200);
    return { cookie: (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!, id: user.id };
  }

  const reauth = (cookie: string) =>
    http().post('/api/v1/auth/reauthenticate').set(CSRF).set('Cookie', cookie).send({ password: PASSWORD }).expect(204);

  async function requestRestart(cookie: string, container = 'homeassistant') {
    const res = await http()
      .post('/api/v1/tools/test.restart/invoke')
      .set(CSRF)
      .set('Cookie', cookie)
      .send({ arguments: { container } })
      .expect(202);
    return res.body as { approvalId: string; invocationId: string };
  }

  const detail = (cookie: string, id: string) => http().get(`/api/v1/approvals/${id}`).set('Cookie', cookie).expect(200);
  const approve = (cookie: string, id: string, confirmation: string) =>
    http().post(`/api/v1/approvals/${id}/approve`).set(CSRF).set('Cookie', cookie).send({ confirmation });

  it('approves and executes once, with step-up and the signed confirmation, fully audited', async () => {
    const admin = await login();
    const { approvalId, invocationId } = await requestRestart(admin.cookie);
    const before = executions.length;

    const pending = await detail(admin.cookie, approvalId);
    expect(pending.body).toMatchObject({
      status: 'pending',
      invocation: { toolId: 'test.restart', riskLevel: 'L2', source: 'user', arguments: { container: 'homeassistant' } },
      confirmation: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });

    await reauth(admin.cookie);
    const res = await approve(admin.cookie, approvalId, pending.body.confirmation).expect(200);

    expect(res.body).toMatchObject({ approval: { status: 'approved', decidedById: admin.id }, result: { restarted: 'homeassistant' } });
    expect(executions.slice(before)).toEqual(['homeassistant']);
    await expect(prisma.toolInvocation.findUnique({ where: { id: invocationId } })).resolves.toMatchObject({ status: 'succeeded' });
    const audit = await prisma.auditEvent.findMany({ where: { actorUserId: admin.id }, orderBy: { id: 'asc' } });
    expect(audit.map((a) => a.action).filter((a) => a.startsWith('tool.') || a.startsWith('approval.'))).toEqual([
      'tool.invoke', // request (pending_approval)
      'approval.approve',
      'tool.invoke_started',
      'tool.invoke',
    ]);
    await expect(detail(admin.cookie, approvalId).then((r) => r.body.confirmation)).resolves.toBeNull();
  });

  it('requires a recent re-authentication', async () => {
    const admin = await login();
    const { approvalId } = await requestRestart(admin.cookie);
    const { body } = await detail(admin.cookie, approvalId);
    const before = executions.length;

    const res = await approve(admin.cookie, approvalId, body.confirmation).expect(403);

    expect(res.body).toMatchObject({ code: 'reauthentication_required' });
    expect(executions.length).toBe(before);
  });

  it('rejects a missing, forged or foreign confirmation without executing', async () => {
    const admin = await login();
    await reauth(admin.cookie);
    const first = await requestRestart(admin.cookie);
    const second = await requestRestart(admin.cookie, 'jellyfin');
    const foreign = (await detail(admin.cookie, second.approvalId)).body.confirmation as string;
    const before = executions.length;

    await http().post(`/api/v1/approvals/${first.approvalId}/approve`).set(CSRF).set('Cookie', admin.cookie).send({}).expect(400);
    await approve(admin.cookie, first.approvalId, 'A'.repeat(43)).expect(403);
    const res = await approve(admin.cookie, first.approvalId, foreign).expect(403);

    expect(res.body).toMatchObject({ code: 'invalid_confirmation' });
    expect(executions.length).toBe(before);
    await expect(prisma.approval.findUnique({ where: { id: first.approvalId } })).resolves.toMatchObject({ status: 'pending' });
    await expect(
      prisma.auditEvent.count({ where: { action: 'approval.approve', outcome: 'denied', targetId: first.approvalId } }),
    ).resolves.toBe(2);
  });

  it('invalidates the confirmation if the stored arguments are tampered with', async () => {
    const admin = await login();
    await reauth(admin.cookie);
    const { approvalId, invocationId } = await requestRestart(admin.cookie);
    const { body } = await detail(admin.cookie, approvalId);
    await prisma.toolInvocation.update({ where: { id: invocationId }, data: { arguments: { container: 'jellyfin' } } });
    const before = executions.length;

    await approve(admin.cookie, approvalId, body.confirmation).expect(403);

    expect(executions.length).toBe(before);
  });

  it('executes at most once under repeated and concurrent approvals', async () => {
    const admin = await login();
    await reauth(admin.cookie);
    const { approvalId } = await requestRestart(admin.cookie);
    const { body } = await detail(admin.cookie, approvalId);
    const before = executions.length;

    const results = await Promise.all([
      approve(admin.cookie, approvalId, body.confirmation),
      approve(admin.cookie, approvalId, body.confirmation),
      approve(admin.cookie, approvalId, body.confirmation),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(executions.length).toBe(before + 1);
    await approve(admin.cookie, approvalId, body.confirmation).expect(409);
    expect(executions.length).toBe(before + 1);
  });

  it('expires pending approvals: approving answers 410 and nothing runs', async () => {
    const admin = await login();
    await reauth(admin.cookie);
    const { approvalId, invocationId } = await requestRestart(admin.cookie);
    const { body } = await detail(admin.cookie, approvalId);
    await prisma.approval.update({ where: { id: approvalId }, data: { expiresAt: new Date(Date.now() - 1_000) } });
    const before = executions.length;

    const res = await approve(admin.cookie, approvalId, body.confirmation).expect(410);

    expect(res.body).toMatchObject({ code: 'approval_expired' });
    expect(executions.length).toBe(before);
    await expect(prisma.approval.findUnique({ where: { id: approvalId } })).resolves.toMatchObject({ status: 'expired' });
    await expect(prisma.toolInvocation.findUnique({ where: { id: invocationId } })).resolves.toMatchObject({ status: 'expired' });
  });

  it('the periodic sweep expires overdue approvals', async () => {
    const admin = await login();
    const { approvalId } = await requestRestart(admin.cookie);
    await prisma.approval.update({ where: { id: approvalId }, data: { expiresAt: new Date(Date.now() - 1_000) } });

    await expect(app.get(ApprovalsService).expireStale()).resolves.toBeGreaterThanOrEqual(1);

    const pendingIds = (await http().get('/api/v1/approvals').set('Cookie', admin.cookie).expect(200)).body.map((a: { id: string }) => a.id);
    expect(pendingIds).not.toContain(approvalId);
    await expect(prisma.auditEvent.count({ where: { action: 'approval.expire', targetId: approvalId } })).resolves.toBe(1);
  });

  it('rejects without executing, and a rejected approval cannot be approved', async () => {
    const admin = await login();
    await reauth(admin.cookie);
    const { approvalId, invocationId } = await requestRestart(admin.cookie);
    const { body } = await detail(admin.cookie, approvalId);
    const before = executions.length;

    await http().post(`/api/v1/approvals/${approvalId}/reject`).set(CSRF).set('Cookie', admin.cookie).send({ note: 'no ahora' }).expect(200);
    await approve(admin.cookie, approvalId, body.confirmation).expect(409);

    expect(executions.length).toBe(before);
    await expect(prisma.toolInvocation.findUnique({ where: { id: invocationId } })).resolves.toMatchObject({ status: 'rejected' });
    await expect(prisma.approval.findUnique({ where: { id: approvalId } })).resolves.toMatchObject({
      status: 'rejected',
      decisionNote: 'no ahora',
      decidedById: admin.id,
    });
  });

  it('is admin-only and requires the CSRF header to decide', async () => {
    const admin = await login();
    const member = await login('member');
    const { approvalId } = await requestRestart(admin.cookie);

    await http().get('/api/v1/approvals').set('Cookie', member.cookie).expect(403);
    await http().get(`/api/v1/approvals/${approvalId}`).set('Cookie', member.cookie).expect(403);
    await http().post(`/api/v1/approvals/${approvalId}/reject`).set(CSRF).set('Cookie', member.cookie).send({}).expect(403);
    await http().post(`/api/v1/approvals/${approvalId}/reject`).set('Cookie', admin.cookie).send({}).expect(403);
    await expect(prisma.approval.findUnique({ where: { id: approvalId } })).resolves.toMatchObject({ status: 'pending' });
  });
});
