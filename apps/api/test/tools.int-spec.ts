import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsString, MaxLength } from 'class-validator';
import request from 'supertest';
import { sleep } from '../src/ai/testing/fake-http.test-helper.js';
import { AppModule } from '../src/app.module.js';
import { UsersService } from '../src/auth/users.service.js';
import { configureApp } from '../src/bootstrap/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { NO_PARAMETERS, NoArguments, TOOL_DEFINITIONS, type ToolDefinition } from '../src/tools/tool.types.js';
import { ToolsService } from '../src/tools/tools.service.js';

const PASSWORD = 'correct horse battery staple';
const CSRF = { 'X-Jarvis-CSRF': '1' };

class EchoArgs {
  @IsString()
  @MaxLength(20)
  text: string;
}

const executions = { toggle: 0, restart: 0 };

const read = (overrides: Partial<ToolDefinition>): ToolDefinition => ({
  id: 'test.read',
  description: 'test tool',
  category: 'read',
  riskLevel: 'L0',
  requiredRoles: ['admin', 'member'],
  parameters: NO_PARAMETERS,
  argsType: NoArguments,
  execute: () => Promise.resolve(null),
  ...overrides,
});

const TEST_TOOLS: ToolDefinition[] = [
  read({
    id: 'test.echo',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string', maxLength: 20 } },
      required: ['text'],
      additionalProperties: false,
    },
    argsType: EchoArgs,
    execute: (args) => Promise.resolve({ echoed: (args as EchoArgs).text }),
  }),
  read({ id: 'test.slow', timeoutMs: 100, execute: () => sleep(2_000) }),
  read({ id: 'test.boom', execute: () => Promise.reject(new Error('cannot open /srv/data/secret.txt')) }),
  read({ id: 'test.big', execute: () => Promise.resolve({ blob: 'x'.repeat(40_000) }) }),
  read({ id: 'test.admin_read', requiredRoles: ['admin'] }),
  read({
    id: 'test.toggle',
    category: 'write',
    riskLevel: 'L1',
    execute: () => Promise.resolve({ toggled: ++executions.toggle }),
  }),
  read({
    id: 'test.restart',
    category: 'write',
    riskLevel: 'L2',
    requiredRoles: ['admin'],
    execute: () => Promise.resolve({ restarted: ++executions.restart }),
  }),
];

async function bootApp(override?: ToolDefinition[]): Promise<INestApplication> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (override) builder = builder.overrideProvider(TOOL_DEFINITIONS).useValue(override);
  const app = (await builder.compile()).createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return app;
}

async function login(app: INestApplication, role: 'admin' | 'member'): Promise<{ cookie: string; id: string }> {
  const username = `u${randomUUID().slice(0, 8)}`;
  const user = await app.get(UsersService).create({ username, displayName: username, password: PASSWORD, role });
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set(CSRF)
    .send({ username, password: PASSWORD })
    .expect(200);
  return { cookie: (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!, id: user.id };
}

describe('Tools (integration, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await bootApp(TEST_TOOLS);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  const invoke = (cookie: string, id: string, args?: unknown) =>
    request(app.getHttpServer())
      .post(`/api/v1/tools/${id}/invoke`)
      .set(CSRF)
      .set('Cookie', cookie)
      .send(args === undefined ? {} : { arguments: args });

  it('lists only the tools the role may use', async () => {
    const member = await login(app, 'member');
    const admin = await login(app, 'admin');

    const forMember = await request(app.getHttpServer()).get('/api/v1/tools').set('Cookie', member.cookie).expect(200);
    const forAdmin = await request(app.getHttpServer()).get('/api/v1/tools').set('Cookie', admin.cookie).expect(200);

    const ids = (res: request.Response) => (res.body as { id: string }[]).map((t) => t.id);
    expect(ids(forMember)).not.toContain('test.admin_read');
    expect(ids(forMember)).not.toContain('test.restart');
    expect(ids(forAdmin)).toEqual(expect.arrayContaining(['test.admin_read', 'test.restart']));
    expect((forMember.body as { id: string; parameters: unknown }[]).find((t) => t.id === 'test.echo')).toMatchObject({
      category: 'read',
      riskLevel: 'L0',
      parameters: { required: ['text'], additionalProperties: false },
    });
  });

  it('runs a read tool, stores the invocation and audits it', async () => {
    const member = await login(app, 'member');

    const res = await invoke(member.cookie, 'test.echo', { text: 'hola' }).expect(200);

    expect(res.body).toEqual({ invocationId: expect.any(String), toolId: 'test.echo', status: 'succeeded', result: { echoed: 'hola' } });
    await expect(prisma.toolInvocation.findUnique({ where: { id: res.body.invocationId } })).resolves.toMatchObject({
      status: 'succeeded',
      source: 'user',
      riskLevel: 'L0',
      arguments: { text: 'hola' },
      result: { echoed: 'hola' },
      requestedById: member.id,
    });
    await expect(
      prisma.auditEvent.count({ where: { action: 'tool.invoke', actorUserId: member.id, outcome: 'success' } }),
    ).resolves.toBe(1);
  });

  it.each<[string, unknown]>([
    ['missing required argument', {}],
    ['extra property', { text: 'hola', path: '/etc/passwd' }],
    ['wrong type (no implicit conversion)', { text: 123 }],
    ['too long', { text: 'x'.repeat(21) }],
    ['array instead of object', ['hola']],
  ])('rejects %s with invalid_arguments and never executes', async (_label, args) => {
    const member = await login(app, 'member');

    const res = await invoke(member.cookie, 'test.echo', args);

    expect(res.status).toBe(400);
    // Arrays are already rejected by the body DTO; everything else by the tool validator.
    if (res.body.code) expect(res.body).toMatchObject({ code: 'invalid_arguments' });
    await expect(prisma.toolInvocation.count({ where: { requestedById: member.id } })).resolves.toBe(0);
  });

  it('neutralizes prototype pollution: dropped by the HTTP layer, rejected for internal callers', async () => {
    const member = await login(app, 'member');
    const polluted = () => JSON.parse('{"text":"hola","__proto__":{"admin":true}}') as unknown;

    const res = await invoke(member.cookie, 'test.echo', polluted()).expect(200);
    await expect(prisma.toolInvocation.findUnique({ where: { id: res.body.invocationId } })).resolves.toMatchObject({
      arguments: { text: 'hola' },
    });
    expect(({} as Record<string, unknown>).admin).toBeUndefined();

    // Callers that bypass the HTTP pipe (e.g. model-proposed calls) hit the service check.
    await expect(
      app.get(ToolsService).invoke({
        toolId: 'test.echo',
        rawArguments: polluted(),
        user: { id: member.id, username: 'x', displayName: 'x', role: 'member' },
        source: 'llm',
      }),
    ).rejects.toMatchObject({ code: 'invalid_arguments', details: ['__proto__: property not allowed'] });
  });

  it('rejects tools outside the allowlist and tools above the role, auditing both', async () => {
    const member = await login(app, 'member');

    await invoke(member.cookie, 'shell.exec', { cmd: 'rm -rf /srv' }).expect(404);
    await invoke(member.cookie, 'test.admin_read').expect(403);
    await invoke(member.cookie, 'test.restart').expect(403);

    const denied = await prisma.auditEvent.findMany({
      where: { action: 'tool.invoke', actorUserId: member.id, outcome: 'denied' },
      orderBy: { id: 'asc' },
    });
    expect(denied.map((e) => [e.targetId, (e.metadata as { reason: string }).reason])).toEqual([
      ['shell.exec', 'unknown_tool'],
      ['test.admin_read', 'role_not_allowed'],
      ['test.restart', 'role_not_allowed'],
    ]);
    await expect(prisma.toolInvocation.count({ where: { requestedById: member.id } })).resolves.toBe(0);
  });

  it('never executes an L2 tool directly: it is stored as pending_approval', async () => {
    const admin = await login(app, 'admin');
    const before = executions.restart;

    const res = await invoke(admin.cookie, 'test.restart').expect(202);

    expect(res.body).toEqual({
      invocationId: expect.any(String),
      toolId: 'test.restart',
      status: 'pending_approval',
      approvalId: expect.any(String),
      expiresAt: expect.any(String),
    });
    expect(executions.restart).toBe(before);
    await expect(prisma.toolInvocation.findUnique({ where: { id: res.body.invocationId } })).resolves.toMatchObject({
      status: 'pending_approval',
      riskLevel: 'L2',
      startedAt: null,
    });
    await expect(prisma.approval.findUnique({ where: { id: res.body.approvalId } })).resolves.toMatchObject({
      status: 'pending',
      toolInvocationId: res.body.invocationId,
    });
  });

  it('audits L1 write tools before acting (fail closed) and after', async () => {
    const member = await login(app, 'member');
    const before = executions.toggle;

    await invoke(member.cookie, 'test.toggle').expect(200);

    expect(executions.toggle).toBe(before + 1);
    const actions = await prisma.auditEvent.findMany({ where: { actorUserId: member.id }, orderBy: { id: 'asc' } });
    expect(actions.map((a) => a.action).filter((a) => a.startsWith('tool.'))).toEqual(['tool.invoke_started', 'tool.invoke']);
  });

  it.each([
    ['test.slow', 504, 'timeout'],
    ['test.boom', 502, 'execution_failed'],
    ['test.big', 502, 'result_too_large'],
  ])('%s fails with %s %s, records it and hides internals', async (toolId, status, code) => {
    const member = await login(app, 'member');

    const res = await invoke(member.cookie, toolId).expect(status);

    expect(res.body).toMatchObject({ code, invocationId: expect.any(String) });
    expect(JSON.stringify(res.body)).not.toContain('/srv/data');
    await expect(prisma.toolInvocation.findUnique({ where: { id: res.body.invocationId } })).resolves.toMatchObject({
      status: 'failed',
      errorCode: code,
      finishedAt: expect.any(Date),
    });
  });

  it('shows invocations only to their owner (admin may list all)', async () => {
    const owner = await login(app, 'member');
    const other = await login(app, 'member');
    const admin = await login(app, 'admin');
    const { body } = await invoke(owner.cookie, 'test.echo', { text: 'mine' }).expect(200);

    const own = await request(app.getHttpServer()).get('/api/v1/tools/invocations').set('Cookie', owner.cookie).expect(200);
    expect(own.body.items.map((i: { id: string }) => i.id)).toEqual([body.invocationId]);
    const otherList = await request(app.getHttpServer()).get('/api/v1/tools/invocations?all=true').set('Cookie', other.cookie).expect(200);
    expect(otherList.body.items).toEqual([]);
    await request(app.getHttpServer()).get(`/api/v1/tools/invocations/${body.invocationId}`).set('Cookie', other.cookie).expect(404);
    await request(app.getHttpServer()).get(`/api/v1/tools/invocations/${body.invocationId}`).set('Cookie', admin.cookie).expect(200);
    const all = await request(app.getHttpServer()).get('/api/v1/tools/invocations?all=true&limit=200').set('Cookie', admin.cookie).expect(200);
    expect(all.body.items.map((i: { id: string }) => i.id)).toContain(body.invocationId);
  });
});

describe('Built-in tools (integration, PostgreSQL)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await bootApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('runs the real read-only tools', async () => {
    const member = await login(app, 'member');
    const call = (id: string, args?: unknown) =>
      request(app.getHttpServer())
        .post(`/api/v1/tools/${id}/invoke`)
        .set(CSRF)
        .set('Cookie', member.cookie)
        .send(args ? { arguments: args } : {})
        .expect(200);

    await expect(call('system.api_health').then((r) => r.body.result)).resolves.toMatchObject({ status: 'ok', database: 'up' });
    await expect(call('ai.list_providers').then((r) => r.body.result)).resolves.toEqual([
      { id: 'ollama', locality: 'local', defaultModel: 'qwen2.5:7b', isDefault: true },
    ]);
    await expect(call('ai.my_usage', { month: '2026-01' }).then((r) => r.body.result)).resolves.toEqual({
      month: '2026-01',
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
    });
  });
});
