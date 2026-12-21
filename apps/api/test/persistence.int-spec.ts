import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { Test } from '@nestjs/testing';
import { AppConfigModule } from '../src/config/app-config.module.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { PrismaService } from '../src/database/prisma.service.js';

const run = promisify(execFile);

describe('Persistence (integration, PostgreSQL)', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, DatabaseModule],
    }).compile();
    prisma = moduleRef.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const createUser = (role: 'admin' | 'member' = 'member') =>
    prisma.user.create({
      data: {
        username: `user-${randomUUID()}`,
        displayName: 'Test user',
        passwordHash: 'not-a-real-hash',
        role,
      },
    });

  it('migrations match schema.prisma (no drift)', async () => {
    // Exit code 0 = empty diff, 2 = schema changed without a migration.
    await expect(
      run(
        process.execPath,
        [
          'node_modules/prisma/build/index.js',
          'migrate',
          'diff',
          '--from-config-datasource',
          '--to-schema',
          'prisma/schema.prisma',
          '--exit-code',
        ],
        { env: process.env },
      ),
    ).resolves.toBeDefined();
  });

  it('stores a conversation with messages and deletes messages with their conversation', async () => {
    const user = await createUser();
    const conversation = await prisma.conversation.create({
      data: {
        userId: user.id,
        title: 'First chat',
        messages: {
          create: [
            { role: 'user', content: 'Hola JARVIS' },
            {
              role: 'assistant',
              content: 'Hola',
              provider: 'ollama',
              model: 'qwen2.5:7b',
              promptTokens: 12,
              completionTokens: 3,
            },
          ],
        },
      },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });

    expect(conversation.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(conversation.messages[1]).toMatchObject({ provider: 'ollama', completionTokens: 3 });

    await prisma.conversation.delete({ where: { id: conversation.id } });
    await expect(
      prisma.message.count({ where: { conversationId: conversation.id } }),
    ).resolves.toBe(0);
  });

  it('rejects duplicate usernames', async () => {
    const user = await createUser();

    await expect(
      prisma.user.create({
        data: { username: user.username, displayName: 'Dup', passwordHash: 'x' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('does not allow deleting a user that still owns conversations (history is preserved)', async () => {
    const user = await createUser();
    await prisma.conversation.create({ data: { userId: user.id, title: 'Keep me' } });

    await expect(prisma.user.delete({ where: { id: user.id } })).rejects.toMatchObject({
      code: 'P2003',
    });
  });

  it('cannot represent L3 (prohibited) actions at the database level', async () => {
    const levels = await prisma.$queryRaw<{ level: string }[]>`
      SELECT unnest(enum_range(NULL::risk_level))::text AS level`;
    expect(levels.map((l) => l.level)).toEqual(['L0', 'L1', 'L2']);

    const user = await createUser();
    await expect(prisma.$executeRaw`
      INSERT INTO tool_invocations (id, tool_id, risk_level, arguments, status, requested_by_id)
      VALUES (${randomUUID()}::uuid, 'shell.exec', 'L3', '{}', 'running', ${user.id}::uuid)`).rejects.toThrow();
  });

  it('allows a single approval per tool invocation', async () => {
    const user = await createUser('admin');
    const invocation = await prisma.toolInvocation.create({
      data: {
        toolId: 'system.restart_container',
        riskLevel: 'L2',
        arguments: { container: 'homeassistant' },
        status: 'pending_approval',
        requestedById: user.id,
      },
    });
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    await prisma.approval.create({ data: { toolInvocationId: invocation.id, expiresAt } });

    await expect(
      prisma.approval.create({ data: { toolInvocationId: invocation.id, expiresAt } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('stores audit events without a foreign key to users', async () => {
    const event = await prisma.auditEvent.create({
      data: {
        actorType: 'user',
        actorUserId: randomUUID(),
        action: 'auth.login',
        outcome: 'denied',
        ipAddress: '100.64.0.10',
      },
    });

    expect(event.metadata).toEqual({});
    expect(event.ipAddress).toBe('100.64.0.10');
  });
});
