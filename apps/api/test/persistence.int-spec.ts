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

  it('enables pgvector and persists enriched memories and knowledge chunks', async () => {
    const ext = await prisma.$queryRaw<{ extname: string }[]>`
      SELECT extname FROM pg_extension WHERE extname = 'vector'`;
    expect(ext).toEqual([{ extname: 'vector' }]);

    const user = await createUser();
    const memory = await prisma.userMemory.create({
      data: {
        userId: user.id,
        category: 'decision',
        kind: 'decision',
        project: 'jarvis-homelab',
        content: 'Elegimos pgvector sobre PostgreSQL 17',
      },
    });
    expect(memory.status).toBe('active');

    await prisma.$executeRaw`
      UPDATE user_memories
      SET embedding = ${'[0.1,0.2,0.3]'}::vector, embedding_model = 'test-embed'
      WHERE id = ${memory.id}::uuid`;

    const nearest = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM user_memories
      WHERE user_id = ${user.id}::uuid AND embedding_model = 'test-embed'
      ORDER BY embedding <=> ${'[0.1,0.2,0.29]'}::vector ASC
      LIMIT 1`;
    expect(nearest).toEqual([{ id: memory.id }]);

    const chunk = await prisma.knowledgeChunk.create({
      data: {
        userId: user.id,
        sourceType: 'note',
        sourceKey: 'adr-0026',
        title: 'ADR-0026',
        project: 'jarvis-homelab',
        chunkIndex: 0,
        content: 'Búsqueda híbrida con RRF.',
      },
    });
    expect(chunk.chunkIndex).toBe(0);
  });

  it('persists metric_samples ordered by captured_at', async () => {
    const t1 = new Date('2026-12-26T10:00:00.000Z');
    const t2 = new Date('2026-12-26T10:05:00.000Z');
    const s1 = await prisma.metricSample.create({
      data: { capturedAt: t1, memoryUsedPct: 45.2, cpuUsagePct: 12.5, containersRunning: 15, warningCount: 0 },
    });
    const s2 = await prisma.metricSample.create({
      data: { capturedAt: t2, memoryUsedPct: 50.1, cpuUsagePct: 20.0, containersRunning: 15, warningCount: 1 },
    });

    const rows = await prisma.metricSample.findMany({
      where: { id: { in: [s1.id, s2.id] } },
      orderBy: { capturedAt: 'asc' },
    });
    expect(rows.map((r) => r.id)).toEqual([s1.id, s2.id]);
    expect(rows[1]?.memoryUsedPct).toBe(50.1);
  });

  it('persists projects, tasks, and notes and sets project_id to null on project deletion', async () => {
    const user = await createUser();
    const project = await prisma.project.create({
      data: { userId: user.id, name: 'JARVIS Homelab', slug: 'jarvis-homelab', description: 'Servidor local' },
    });
    const task = await prisma.task.create({
      data: { userId: user.id, projectId: project.id, title: 'Calibrar micrófono', priority: 'high' },
    });
    const note = await prisma.note.create({
      data: {
        userId: user.id,
        projectId: project.id,
        title: 'Ideas Etapa 5',
        content: 'Integrar agenda unificada.',
        tags: ['jarvis', 'roadmap'],
        pinned: true,
      },
    });

    await prisma.project.delete({ where: { id: project.id } });

    const reloadedTask = await prisma.task.findUnique({ where: { id: task.id } });
    const reloadedNote = await prisma.note.findUnique({ where: { id: note.id } });
    expect(reloadedTask?.projectId).toBeNull();
    expect(reloadedNote?.projectId).toBeNull();
    expect(reloadedNote?.tags).toEqual(['jarvis', 'roadmap']);
  });

  it('persists automations, automation_runs, and user_profile notification preferences with cascade delete', async () => {
    const user = await createUser();
    const profile = await prisma.userProfile.create({
      data: { userId: user.id, ntfyTopic: 'jarvis-miguel', quietHoursStart: 23, quietHoursEnd: 8 },
    });
    expect(profile.ntfyTopic).toBe('jarvis-miguel');

    const automation = await prisma.automation.create({
      data: {
        userId: user.id,
        name: 'Resumen diario',
        scheduleHour: 8,
        scheduleMinute: 30,
        actionType: 'notify_digest',
      },
    });
    const run = await prisma.automationRun.create({
      data: {
        automationId: automation.id,
        userId: user.id,
        status: 'succeeded',
        trigger: 'manual',
        summary: 'Enviado OK',
      },
    });

    await prisma.automation.delete({ where: { id: automation.id } });
    expect(await prisma.automationRun.findUnique({ where: { id: run.id } })).toBeNull();
  });
});
