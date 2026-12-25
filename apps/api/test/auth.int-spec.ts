import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { MAX_FAILED_LOGINS } from '../src/auth/auth.constants.js';
import { hashSessionToken } from '../src/auth/session-token.js';
import { generateTotp } from '../src/auth/totp.crypto.js';
import { UsersService } from '../src/auth/users.service.js';
import { configureApp } from '../src/bootstrap/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';

const PASSWORD = 'correct horse battery staple';
const CSRF = { 'X-Jarvis-CSRF': '1' };

describe('Auth (integration, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let users: UsersService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.init();
    prisma = app.get(PrismaService);
    users = app.get(UsersService);
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  async function createUser(role: 'admin' | 'member' = 'member') {
    const username = `u${randomUUID().slice(0, 8)}`;
    const user = await users.create({ username, displayName: username, password: PASSWORD, role });
    return { ...user, username };
  }

  function login(username: string, password = PASSWORD) {
    return http().post('/api/v1/auth/login').set(CSRF).send({ username, password });
  }

  function sessionCookie(res: request.Response): string {
    const header = res.headers['set-cookie'] as unknown as string[];
    const cookie = header.find((c) => c.startsWith('jarvis_session='));
    if (!cookie) throw new Error('no session cookie');
    return cookie.split(';')[0] as string;
  }

  it('logs in, sets a hardened cookie and stores only the token HMAC', async () => {
    const user = await createUser();

    const res = await login(user.username.toUpperCase()).expect(200);

    expect(res.body).toEqual({
      id: user.id,
      username: user.username,
      displayName: user.username,
      role: 'member',
      totpEnabled: false,
    });
    const raw = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('jarvis_session='))!;
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/Secure/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(raw).toMatch(/Path=\/api/i);

    const token = sessionCookie(res).split('=')[1]!;
    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.tokenHash).toBe(hashSessionToken(token, process.env.SESSION_SECRET!));
    expect(sessions[0]!.tokenHash).not.toContain(token);

    await http().get('/api/v1/auth/me').set('Cookie', sessionCookie(res)).expect(200, res.body);
  });

  it('answers the same 401 for unknown users and wrong passwords, and audits both', async () => {
    const user = await createUser();

    const unknown = await login(`ghost-${randomUUID().slice(0, 8)}`).expect(401);
    const wrong = await login(user.username, 'wrong password here').expect(401);

    expect(unknown.body).toEqual(wrong.body);
    expect(unknown.headers['set-cookie']).toBeUndefined();
    const events = await prisma.auditEvent.findMany({
      where: { action: 'auth.login', targetId: user.id },
    });
    expect(events).toEqual([
      expect.objectContaining({ outcome: 'failure', metadata: expect.objectContaining({ reason: 'bad_password' }) }),
    ]);
    expect(JSON.stringify(events)).not.toContain('wrong password here');
  });

  it(`locks the account after ${MAX_FAILED_LOGINS} failures: even the right password gets 429`, async () => {
    const user = await createUser();
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) await login(user.username, 'wrong password here').expect(401);

    await login(user.username).expect(429);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    await expect(
      prisma.auditEvent.count({
        where: { action: 'auth.login', targetId: user.id, outcome: 'denied' },
      }),
    ).resolves.toBe(1);
  });

  it('rejects disabled users with the generic 401', async () => {
    const user = await createUser();
    await prisma.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });

    await login(user.username).expect(401);
  });

  it('logout revokes the session server-side', async () => {
    const user = await createUser();
    const cookie = sessionCookie(await login(user.username).expect(200));

    await http().post('/api/v1/auth/logout').set(CSRF).set('Cookie', cookie).expect(204);

    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(401);
  });

  it('rejects expired, idle and disabled-user sessions', async () => {
    const user = await createUser();
    const cookie = sessionCookie(await login(user.username).expect(200));
    const [session] = await prisma.session.findMany({ where: { userId: user.id } });
    const me = () => http().get('/api/v1/auth/me').set('Cookie', cookie);

    await prisma.session.update({ where: { id: session!.id }, data: { lastSeenAt: new Date(Date.now() - 13 * 3_600_000) } });
    await me().expect(401);

    await prisma.session.update({ where: { id: session!.id }, data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() - 1) } });
    await me().expect(401);

    await prisma.session.update({ where: { id: session!.id }, data: { expiresAt: new Date(Date.now() + 3_600_000) } });
    await me().expect(200);
    await prisma.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
    await me().expect(401);
  });

  it('requires the CSRF header on logout even with a valid session', async () => {
    const user = await createUser();
    const cookie = sessionCookie(await login(user.username).expect(200));

    await http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(403);
    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
  });

  it('reauthenticate records the step-up only with the right password', async () => {
    const user = await createUser('admin');
    const cookie = sessionCookie(await login(user.username).expect(200));
    const reauth = (password: string) =>
      http().post('/api/v1/auth/reauthenticate').set(CSRF).set('Cookie', cookie).send({ password });

    await reauth('wrong password here').expect(401);
    let [session] = await prisma.session.findMany({ where: { userId: user.id } });
    expect(session!.reauthenticatedAt).toBeNull();

    await reauth(PASSWORD).expect(204);
    [session] = await prisma.session.findMany({ where: { userId: user.id } });
    expect(Date.now() - session!.reauthenticatedAt!.getTime()).toBeLessThan(10_000);
  });

  it('GET /api/v1/audit is admin-only and returns the login events', async () => {
    const member = await createUser('member');
    const admin = await createUser('admin');
    const memberCookie = sessionCookie(await login(member.username).expect(200));
    const adminCookie = sessionCookie(await login(admin.username).expect(200));

    await http().get('/api/v1/audit').set('Cookie', memberCookie).expect(403);

    const res = await http()
      .get('/api/v1/audit')
      .query({ action: 'auth.login', actorUserId: admin.id, outcome: 'success' })
      .set('Cookie', adminCookie)
      .expect(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ action: 'auth.login', outcome: 'success', actorUserId: admin.id });
    expect(res.body.items[0].requestId).toMatch(/^[0-9a-f-]{36}$/);

    await http().get('/api/v1/audit').query({ limit: '1000' }).set('Cookie', adminCookie).expect(400);
  });

  it('supports TOTP 2FA setup, enable, login/reauthenticate with TOTP or single-use recovery code, and disable', async () => {
    const user = await createUser('admin');
    const cookie = sessionCookie(await login(user.username).expect(200));

    await http().get('/api/v1/auth/totp/status').set('Cookie', cookie).expect(200, {
      enabled: false,
      enabledAt: null,
      recoveryCodesRemaining: 0,
    });

    const setupRes = await http().post('/api/v1/auth/totp/setup').set(CSRF).set('Cookie', cookie).expect(200);
    const { secret, otpauthUri } = setupRes.body as { secret: string; otpauthUri: string };
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(otpauthUri).toContain(`secret=${secret}`);

    const enableRes = await http()
      .post('/api/v1/auth/totp/enable')
      .set(CSRF)
      .set('Cookie', cookie)
      .send({ code: generateTotp(secret) })
      .expect(200);
    const recoveryCodes = enableRes.body.recoveryCodes as string[];
    expect(enableRes.body.enabled).toBe(true);
    expect(recoveryCodes).toHaveLength(8);

    const noTotp = await http().post('/api/v1/auth/login').set(CSRF).send({ username: user.username, password: PASSWORD }).expect(401);
    expect(noTotp.body).toMatchObject({ code: 'totp_required' });

    await http()
      .post('/api/v1/auth/login')
      .set(CSRF)
      .send({ username: user.username, password: PASSWORD, totpCode: '000000' })
      .expect(401);

    const login2fa = await http()
      .post('/api/v1/auth/login')
      .set(CSRF)
      .send({ username: user.username, password: PASSWORD, totpCode: generateTotp(secret) })
      .expect(200);
    expect(login2fa.body.totpEnabled).toBe(true);
    const cookie2fa = sessionCookie(login2fa);

    // Step-up reauth accepts a single-use recovery code once and rejects replay
    await http()
      .post('/api/v1/auth/reauthenticate')
      .set(CSRF)
      .set('Cookie', cookie2fa)
      .send({ password: PASSWORD, totpCode: recoveryCodes[0] })
      .expect(204);
    await http()
      .post('/api/v1/auth/reauthenticate')
      .set(CSRF)
      .set('Cookie', cookie2fa)
      .send({ password: PASSWORD, totpCode: recoveryCodes[0] })
      .expect(401);

    const statusAfter = await http().get('/api/v1/auth/totp/status').set('Cookie', cookie2fa).expect(200);
    expect(statusAfter.body.recoveryCodesRemaining).toBe(7);

    await http()
      .post('/api/v1/auth/totp/disable')
      .set(CSRF)
      .set('Cookie', cookie2fa)
      .send({ password: PASSWORD, code: recoveryCodes[1] })
      .expect(204);

    const loginAfterDisable = await login(user.username).expect(200);
    expect(loginAfterDisable.body.totpEnabled).toBe(false);
  });
});
