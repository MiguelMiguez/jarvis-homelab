import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AGENT_PROFILES } from '../src/agents/agent-registry.js';
import { LLM_PROVIDERS } from '../src/ai/llm.types.js';
import { OllamaProvider } from '../src/ai/providers/ollama.provider.js';
import { OpenAiCompatibleProvider } from '../src/ai/providers/openai-compatible.provider.js';
import { sleep, startFakeServer, type FakeServer } from '../src/ai/testing/fake-http.test-helper.js';
import { AppModule } from '../src/app.module.js';
import { UsersService } from '../src/auth/users.service.js';
import { configureApp } from '../src/bootstrap/configure-app.js';
import { buildSystemPrompt, SYSTEM_PROMPT } from '../src/chat/chat-context.js';
import { PrismaService } from '../src/database/prisma.service.js';

const PASSWORD = 'correct horse battery staple';
const CSRF = { 'X-Jarvis-CSRF': '1' };
const TIMEOUTS = { firstTokenMs: 5_000, idleMs: 5_000, totalMs: 20_000 };

type Scenario = 'ok' | 'not_found' | 'slow';

interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .filter((block) => block.startsWith('event:'))
    .map((block) => {
      const [eventLine, dataLine] = block.split('\n');
      return { event: eventLine!.slice(7), data: JSON.parse(dataLine!.slice(6)) as Record<string, unknown> };
    });
}

describe('Chat (integration, PostgreSQL + fake providers over HTTP)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ollama: FakeServer;
  let cloud: FakeServer;
  let baseUrl: string;
  let scenario: Scenario = 'ok';
  let ollamaAborts = 0;

  beforeAll(async () => {
    ollama = await startFakeServer(async (_req, res) => {
      if (scenario === 'not_found') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end('{"error":"model \'fake-model\' not found"}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write('{"message":{"content":"Hola"},"done":false}\n');
      if (scenario === 'slow') {
        res.on('close', () => (ollamaAborts += 1));
        return; // keep the stream open until the client aborts
      }
      await sleep(5);
      res.write('{"message":{"content":" mundo"},"done":false}\n');
      res.end('{"done":true,"done_reason":"stop","prompt_eval_count":21,"eval_count":2}\n');
    });
    cloud = await startFakeServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"cloud"},"finish_reason":"stop"}]}\n\n');
      res.write('data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":1}}\n\n');
      res.end('data: [DONE]\n\n');
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LLM_PROVIDERS)
      .useValue([
        new OllamaProvider({ baseUrl: ollama.url, defaultModel: 'fake-model', maxConcurrency: 4 }, TIMEOUTS),
        new OpenAiCompatibleProvider(
          {
            id: 'openai',
            baseUrl: `${cloud.url}/v1`,
            apiKey: 'sk-fake-key-0123456789',
            defaultModel: 'cloud-model',
            inputUsdPerMTok: 1,
            outputUsdPerMTok: 1,
            monthlyBudgetUsd: 5,
            maxConcurrency: 2,
          },
          TIMEOUTS,
        ),
      ])
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    const server = app.getHttpServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
    await ollama.close();
    await cloud.close();
  });

  beforeEach(() => {
    scenario = 'ok';
  });

  const http = () => request(app.getHttpServer());

  async function newUserWithName(): Promise<{ cookie: string; username: string }> {
    const username = `u${randomUUID().slice(0, 8)}`;
    await app.get(UsersService).create({ username, displayName: username, password: PASSWORD, role: 'member' });
    const res = await http().post('/api/v1/auth/login').set(CSRF).send({ username, password: PASSWORD }).expect(200);
    return { cookie: (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!, username };
  }

  async function newUser(): Promise<string> {
    return (await newUserWithName()).cookie;
  }

  interface SentBody {
    model?: string;
    messages: { role: string; content: string }[];
    tools?: { function: { name: string } }[];
  }

  /** Tool names as the app knows them (the OpenAI-compatible provider encodes "." as "-"). */
  const toolNames = (body: SentBody) => (body.tools ?? []).map((t) => t.function.name.replace('-', '.'));

const DEFAULT_AGENT = AGENT_PROFILES.find((a) => a.id === 'orchestrator')!;

  /**
   * Local providers get the persona, the personal-tools sentence and the personal context block.
   * The block embeds the current local date/time, so it is checked structurally, not verbatim.
   */
  function expectLocalSystemPrompt(content: string, displayName: string): void {
    const header = buildSystemPrompt(undefined, { hasTools: true, hasPersonalTools: true }, null, DEFAULT_AGENT);
    expect(content.startsWith(`${header}\n\n--- Contexto personal (solo local) ---\n`)).toBe(true);
    expect(content).toContain(`Usuario: ${displayName} | Zona horaria: America/Argentina/Buenos_Aires | Fecha/hora local: `);
    // A fresh user has no memories or reminders.
    expect(content).not.toMatch(/Recuerdos guardados|Recordatorios pendientes/);
  }

  async function newConversation(cookie: string, body: Record<string, unknown> = {}): Promise<string> {
    const res = await http().post('/api/v1/conversations').set(CSRF).set('Cookie', cookie).send(body).expect(201);
    return res.body.id as string;
  }

  function send(cookie: string, conversationId: string, body: Record<string, unknown>) {
    return http()
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set(CSRF)
      .set('Cookie', cookie)
      .send(body)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => done(null, text));
      });
  }

  /** Raw request that resolves on the first delta and returns a function to disconnect. */
  function openStream(cookie: string, conversationId: string): Promise<{ disconnect: () => void }> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(`${baseUrl}/api/v1/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { ...CSRF, Cookie: cookie, 'content-type': 'application/json' },
      });
      req.on('response', (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          if (chunk.includes('event: delta')) resolve({ disconnect: () => req.destroy() });
        });
      });
      req.on('error', (error) => {
        if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(error);
      });
      req.end(JSON.stringify({ content: 'contá hasta mil' }));
    });
  }

  /** GET …/generation/stream that resolves once the replay delta arrived; keeps reading until the server ends it. */
  function openResume(cookie: string, conversationId: string): Promise<{ text: () => string; ended: Promise<void> }> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(`${baseUrl}/api/v1/conversations/${conversationId}/generation/stream`, {
        method: 'GET',
        headers: { Cookie: cookie },
      });
      req.on('response', (res) => {
        let body = '';
        const ended = new Promise<void>((done) => res.on('end', () => done()));
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
          if (body.includes('event: delta')) resolve({ text: () => body, ended });
        });
      });
      req.on('error', reject);
      req.end();
    });
  }

  async function waitFor(check: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await check()) return;
      await sleep(25);
    }
    throw new Error('condition not met in time');
  }

  it('streams a reply over SSE and stores both messages, title and usage', async () => {
    const { cookie, username } = await newUserWithName();
    const id = await newConversation(cookie);
    const before = ollama.requests.length;

    const res = await send(cookie, id, { content: '  ¿Hola JARVIS?  ' }).expect(200);

    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    const events = parseSse(res.body as string);
    // Deltas produced before the client attached are replayed merged: compare the text, not the count.
    expect(events[0]!.event).toBe('user_message');
    expect(events[1]!.event).toBe('start');
    expect(events.at(-1)!.event).toBe('done');
    expect(events.slice(2, -1).every((e) => e.event === 'delta')).toBe(true);
    expect(events.slice(2, -1).map((e) => e.data.text).join('')).toBe('Hola mundo');
    expect(events[0]!.data).toMatchObject({ role: 'user', content: '¿Hola JARVIS?', status: 'complete' });
    expect(events[1]!.data).toEqual({
      provider: 'ollama',
      model: 'fake-model',
      locality: 'local',
      agentId: 'orchestrator',
      agentName: 'Asistente general',
      messageId: expect.any(String),
    });
    const done = events.at(-1)!;
    expect(done.data).toEqual({
      messageId: events[1]!.data.messageId,
      usage: { promptTokens: 21, completionTokens: 2 },
      finishReason: 'stop',
    });

    const sent = JSON.parse(ollama.requests[before]!.body) as SentBody;
    expect(sent.model).toBe('fake-model');
    expect(sent.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expectLocalSystemPrompt(sent.messages[0]!.content, username);
    expect(sent.messages[1]).toEqual({ role: 'user', content: '¿Hola JARVIS?' });
    // Local provider: personal tools (incl. home.*) are offered; admin-only ones are not (member).
    const offered = toolNames(sent);
    expect(offered).toEqual(expect.arrayContaining(['system.api_health', 'memory.remember', 'reminder.create', 'home.call_service']));
    expect(offered).not.toContain('notify.send');
    expect(offered).not.toContain('home.run_script');

    const detail = await http().get(`/api/v1/conversations/${id}`).set('Cookie', cookie).expect(200);
    expect(detail.body.title).toBe('¿Hola JARVIS?');
    expect(detail.body.messages).toMatchObject([
      { role: 'user', content: '¿Hola JARVIS?', status: 'complete' },
      {
        id: done.data.messageId,
        role: 'assistant',
        content: 'Hola mundo',
        status: 'complete',
        errorCode: null,
        provider: 'ollama',
        model: 'fake-model',
        completionTokens: 2,
      },
    ]);
    expect(detail.body.activeGeneration).toBeNull();
    await expect(prisma.llmUsage.findFirst({ where: { conversationId: id } })).resolves.toMatchObject({
      provider: 'ollama',
      outcome: 'success',
      promptTokens: 21,
    });
  });

  it('sends the previous turns as context on the next message', async () => {
    const { cookie, username } = await newUserWithName();
    const id = await newConversation(cookie);
    await send(cookie, id, { content: 'primero' }).expect(200);
    const before = ollama.requests.length;

    await send(cookie, id, { content: 'segundo' }).expect(200);

    const sent = JSON.parse(ollama.requests[before]!.body) as SentBody;
    expect(sent.messages[0]!.role).toBe('system');
    expectLocalSystemPrompt(sent.messages[0]!.content, username);
    expect(sent.messages.slice(1).map((m) => `${m.role}:${m.content}`)).toEqual([
      'user:primero',
      'assistant:Hola mundo',
      'user:segundo',
    ]);
  });

  it("hides other users' conversations (404) and validates ids and bodies", async () => {
    const owner = await newUser();
    const intruder = await newUser();
    const id = await newConversation(owner);

    await http().get(`/api/v1/conversations/${id}`).set('Cookie', intruder).expect(404);
    await send(intruder, id, { content: 'hola' }).expect(404);
    await http().patch(`/api/v1/conversations/${id}`).set(CSRF).set('Cookie', intruder).send({ title: 'x' }).expect(404);
    await http().get('/api/v1/conversations/not-a-uuid').set('Cookie', owner).expect(400);

    await send(owner, id, { content: '   ' }).expect(400);
    await send(owner, id, { content: 'x'.repeat(8_001) }).expect(400);
    await send(owner, id, { content: 'hola', role: 'system' }).expect(400);
    await expect(prisma.message.count({ where: { conversationId: id } })).resolves.toBe(0);
  });

  it('never sends a sensitive conversation to the cloud provider, and allows it for standard ones', async () => {
    const cookie = await newUser();
    const sensitive = await newConversation(cookie, { sensitivity: 'sensitive' });
    const standard = await newConversation(cookie);
    const cloudBefore = cloud.requests.length;

    const refused = await send(cookie, sensitive, { content: 'estado de la alarma', provider: 'openai' }).expect(403);
    expect(JSON.parse(refused.body as string)).toMatchObject({ code: 'sensitive_data_blocked' });
    expect(cloud.requests.length).toBe(cloudBefore);
    await expect(prisma.message.count({ where: { conversationId: sensitive } })).resolves.toBe(0);

    const ok = await send(cookie, standard, { content: 'contame un chiste', provider: 'openai' }).expect(200);
    expect(parseSse(ok.body as string).at(-1)).toMatchObject({ event: 'done' });
    expect(cloud.requests.length).toBe(cloudBefore + 1);

    // Standard conversation on cloud: persona + non-personal tools sentence only. No personal
    // context (no date/time, so the prompt is deterministic) and no personal tools (ADR-0007).
    const sent = JSON.parse(cloud.requests[cloudBefore]!.body) as SentBody;
    expect(sent.messages[0]).toEqual({
      role: 'system',
      content: buildSystemPrompt(undefined, { hasTools: true, hasPersonalTools: false }, null, DEFAULT_AGENT),
    });
    expect(sent.messages[0]!.content.startsWith(SYSTEM_PROMPT)).toBe(true);
    expect(sent.messages[0]!.content).not.toContain('Contexto personal');
    const offered = toolNames(sent);
    expect(offered).toContain('system.api_health');
    expect(offered.filter((n) => /^(home|memory|reminder)\.|^system\.current_time$/.test(n))).toEqual([]);
  });

  it('makes sensitivity one-way, in the API and in the database', async () => {
    const cookie = await newUser();
    const id = await newConversation(cookie);

    await http().patch(`/api/v1/conversations/${id}`).set(CSRF).set('Cookie', cookie).send({ sensitivity: 'sensitive' }).expect(200);
    await http().patch(`/api/v1/conversations/${id}`).set(CSRF).set('Cookie', cookie).send({ sensitivity: 'standard' }).expect(400);
    await expect(
      prisma.conversation.update({ where: { id }, data: { sensitivity: 'standard' } }),
    ).rejects.toThrow(/cannot be downgraded/);
  });

  it('reports provider failures after the stream started as an SSE error and stores the reply as error', async () => {
    const cookie = await newUser();
    const id = await newConversation(cookie);
    scenario = 'not_found';

    const res = await send(cookie, id, { content: 'hola' }).expect(200);

    const events = parseSse(res.body as string);
    expect(events.map((e) => e.event)).toEqual(['user_message', 'start', 'error']);
    expect(events[2]!.data).toMatchObject({ code: 'model_not_found', retryable: false });
    await expect(
      prisma.message.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } }),
    ).resolves.toMatchObject([
      { role: 'user', status: 'complete' },
      { role: 'assistant', status: 'error', errorCode: 'model_not_found', content: '' },
    ]);
    const list = await http().get('/api/v1/conversations').set('Cookie', cookie).expect(200);
    expect(list.body.items[0]).toMatchObject({ id, activeGeneration: null, lastAssistantStatus: 'error' });
  });

  it('keeps generating after the client disconnects; resume replays it; cancel stops it and frees the GPU', async () => {
    const cookie = await newUser();
    const intruder = await newUser();
    const id = await newConversation(cookie);
    scenario = 'slow';
    const abortsBefore = ollamaAborts;

    // Nothing running yet: resume and cancel answer 204.
    await http().get(`/api/v1/conversations/${id}/generation/stream`).set('Cookie', cookie).expect(204);
    await http().post(`/api/v1/conversations/${id}/generation/cancel`).set(CSRF).set('Cookie', cookie).expect(204);

    const stream = await openStream(cookie, id);
    // A second message while the first is still generating is refused.
    const busy = await send(cookie, id, { content: 'otro' }).expect(409);
    expect(JSON.parse(busy.body as string)).toMatchObject({ code: 'generation_in_progress' });
    stream.disconnect();
    await sleep(100);

    // The disconnect did not reach the provider: the generation is still running and visible.
    expect(ollamaAborts).toBe(abortsBefore);
    const list = await http().get('/api/v1/conversations').set('Cookie', cookie).expect(200);
    const item = list.body.items.find((c: { id: string }) => c.id === id);
    expect(item.activeGeneration).toMatchObject({ messageId: expect.any(String), status: 'streaming' });
    const detail = await http().get(`/api/v1/conversations/${id}`).set('Cookie', cookie).expect(200);
    expect(detail.body.messages.at(-1)).toMatchObject({ role: 'assistant', status: 'streaming', content: 'Hola' });

    // Other users cannot see or stop it.
    await http().get(`/api/v1/conversations/${id}/generation/stream`).set('Cookie', intruder).expect(404);
    await http().post(`/api/v1/conversations/${id}/generation/cancel`).set(CSRF).set('Cookie', intruder).expect(404);

    // Resume: replay of the accumulated text, then the stream stays open (live).
    const resumed = await openResume(cookie, id);
    expect(parseSse(resumed.text())).toMatchObject([
      { event: 'user_message' },
      { event: 'start', data: { messageId: item.activeGeneration.messageId } },
      { event: 'delta', data: { text: 'Hola' } },
    ]);

    const cancel = await http().post(`/api/v1/conversations/${id}/generation/cancel`).set(CSRF).set('Cookie', cookie).expect(200);
    expect(cancel.body).toEqual({ messageId: item.activeGeneration.messageId, status: 'cancelled' });
    await resumed.ended;
    expect(parseSse(resumed.text()).at(-1)).toEqual({
      event: 'error',
      data: { code: 'cancelled', message: 'Generation cancelled', retryable: false },
    });

    await waitFor(async () => ollamaAborts > abortsBefore);
    await waitFor(async () => (await prisma.llmUsage.count({ where: { conversationId: id, outcome: 'cancelled' } })) === 1);
    await expect(prisma.message.findFirst({ where: { conversationId: id, role: 'assistant' } })).resolves.toMatchObject({
      status: 'cancelled',
      errorCode: 'cancelled',
      content: 'Hola',
    });

    scenario = 'ok';
    await send(cookie, id, { content: 'de nuevo' }).expect(200);
  });

  it('lists, paginates and archives conversations; archived ones refuse new messages', async () => {
    const cookie = await newUser();
    const ids = [await newConversation(cookie, { title: 'a' }), await newConversation(cookie, { title: 'b' }), await newConversation(cookie, { title: 'c' })];

    const first = await http().get('/api/v1/conversations?limit=2').set('Cookie', cookie).expect(200);
    const second = await http().get(`/api/v1/conversations?limit=2&cursor=${first.body.nextCursor}`).set('Cookie', cookie).expect(200);
    expect([...first.body.items, ...second.body.items].map((c: { id: string }) => c.id).sort()).toEqual([...ids].sort());
    expect(second.body.nextCursor).toBeNull();

    await http().patch(`/api/v1/conversations/${ids[0]}`).set(CSRF).set('Cookie', cookie).send({ archived: true }).expect(200);
    const active = await http().get('/api/v1/conversations').set('Cookie', cookie).expect(200);
    const archived = await http().get('/api/v1/conversations?archived=true').set('Cookie', cookie).expect(200);
    expect(active.body.items.map((c: { id: string }) => c.id)).not.toContain(ids[0]);
    expect(archived.body.items.map((c: { id: string }) => c.id)).toEqual([ids[0]]);
    await send(cookie, ids[0]!, { content: 'hola' }).expect(409);
  });
});
