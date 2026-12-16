import { createHash, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app';
import { hashSecret } from '../src/common/utils/hash';
import { config } from '../src/config';
import { mailService } from '../src/modules/notifications/mail.service';
import { prisma } from '../src/prisma';

describe('Auth sessions (FR-AUTH-05)', () => {
  const app = createApp();
  const password = 'refresh e2e test password';
  let passwordHash: string;

  const refresh = (cookie: string) =>
    request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);

  beforeAll(async () => {
    passwordHash = await hashSecret(password);
  });

  afterAll(() => prisma.$disconnect());

  async function signInCashier() {
    const username = `refresh-${randomUUID()}`;
    const user = await prisma.user.create({
      data: { username, fullName: 'Refresh Test Cashier', role: 'CASHIER', passwordHash },
    });
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: username, password })
      .expect(200);
    const [header] = login.get('Set-Cookie') ?? [];
    return {
      userId: user.id,
      username,
      cookie: header.split(';')[0],
      accessToken: login.body.accessToken,
    };
  }

  it('rotates a refresh token once when two requests race (US-AUTH-04-AC3)', async () => {
    const session = await signInCashier();

    const responses = await Promise.all([refresh(session.cookie), refresh(session.cookie)]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 401]);

    const success = responses.find(({ status }) => status === 200);
    expect(success?.body.accessToken).toEqual(expect.any(String));
    expect(success?.body.accessToken).not.toBe(session.accessToken);

    const sessions = await prisma.refreshToken.findMany({ where: { userId: session.userId } });
    expect(sessions).toHaveLength(2);
    expect(sessions.filter(({ revokedAt }) => revokedAt === null)).toHaveLength(1);

    await refresh(session.cookie).expect(401);
    const [replacementHeader] = success?.get('Set-Cookie') ?? [];
    await refresh(replacementHeader.split(';')[0]).expect(200);
  });

  it('rejects an expired cookie without creating a replacement session (US-AUTH-04-AC2)', async () => {
    const session = await signInCashier();
    await prisma.refreshToken.updateMany({
      where: { userId: session.userId },
      data: { expiresAt: new Date(0) },
    });

    const response = await refresh(session.cookie).expect(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(response.get('Set-Cookie')).toBeUndefined();
    const sessions = await prisma.refreshToken.findMany({ where: { userId: session.userId } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0].revokedAt).toBeNull();
  });

  it('rolls back rotation for a deactivated account (US-ADM-05-AC3, US-MGR-04-AC4)', async () => {
    const session = await signInCashier();
    await prisma.user.update({ where: { id: session.userId }, data: { status: 'DEACTIVATED' } });

    const response = await refresh(session.cookie).expect(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(response.get('Set-Cookie')).toBeUndefined();
    const sessions = await prisma.refreshToken.findMany({ where: { userId: session.userId } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0].revokedAt).toBeNull();
    await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: session.username, password })
      .expect(401);
  });

  it('logs out the current session and leaves another session for the same account usable (US-AUTH-04-AC4)', async () => {
    const session = await signInCashier();
    const otherLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: session.username, password })
      .expect(200);
    const [otherHeader] = otherLogin.get('Set-Cookie') ?? [];

    const logout = () => request(app).post('/api/v1/auth/logout').set('Cookie', session.cookie);
    await logout().expect(204, '');
    await logout().expect(204, '');
    await refresh(session.cookie).expect(401);
    await refresh(otherHeader.split(';')[0]).expect(200);
  });

  it('replaces a preset parent password and allows login with the new one (US-AUTH-06-AC2)', async () => {
    const email = `preset-${randomUUID()}@example.test`;
    const newPassword = 'new parent password';
    const parent = await prisma.user.create({
      data: {
        email,
        fullName: 'Preset Parent',
        role: 'PARENT',
        passwordHash,
        mustChangePassword: true,
      },
    });
    const signIn = (value: string) =>
      request(app).post('/api/v1/auth/login').send({ identifier: email, password: value });
    const login = await signIn(password).expect(200);

    await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ currentPassword: password, newPassword })
      .expect(204, '');

    expect(await prisma.user.findUnique({ where: { id: parent.id } })).toMatchObject({
      mustChangePassword: false,
    });
    await signIn(password).expect(401);
    await signIn(newPassword).expect(200);
  });
});

describe('Auth password recovery (FR-AUTH-03)', () => {
  const app = createApp();
  app.set('trust proxy', 'loopback');

  afterEach(() => jest.restoreAllMocks());
  afterAll(() => prisma.$disconnect());

  it('stores only the digest of the token sent by email', async () => {
    const email = `recovery-${randomUUID()}@example.test`;
    const user = await prisma.user.create({
      data: {
        email,
        fullName: 'Recovery Test Parent',
        role: 'PARENT',
        passwordHash: await hashSecret('recovery test password'),
      },
    });
    const send = jest.spyOn(mailService, 'send').mockResolvedValue(undefined);

    await request(app).post('/api/v1/auth/forgot-password').send({ email }).expect(204, '');

    expect(send).toHaveBeenCalledWith(email, expect.any(String), expect.any(String));
    const token = send.mock.calls[0][2].match(/\?token=([A-Za-z0-9_-]+)/)![1];
    const records = await prisma.passwordResetToken.findMany({ where: { userId: user.id } });
    expect(records).toHaveLength(1);
    expect(records[0].tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(records[0].usedAt).toBeNull();
  });

  it('lets a parent created by the school set a password from the setup link and sign in (US-AUTH-02-AC1, US-AUTH-02-AC2)', async () => {
    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@schoolcoin.local' },
    });
    const token = jwt.sign({ sub: admin.id, role: admin.role }, config.jwt.accessSecret, {
      expiresIn: '5m',
    });
    const student = await prisma.student.create({
      data: {
        studentCode: `S${randomUUID()}`,
        fullName: 'Setup Link Student',
        className: '6A',
        wallet: { create: {} },
      },
    });
    const email = `setup-${randomUUID()}@example.test`;
    const password = 'first parent password';
    const send = jest.spyOn(mailService, 'send').mockResolvedValue(undefined);

    const started = Date.now();
    await request(app)
      .post('/api/v1/admin/parents')
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: 'New Parent', email, studentIds: [student.id] })
      .expect(201);
    expect(send).toHaveBeenCalledTimes(1);
    const setupToken = send.mock.calls[0][2].match(/\?token=([A-Za-z0-9_-]+)/)![1];
    const { expiresAt } = await prisma.passwordResetToken.findFirstOrThrow({
      where: { user: { email } },
    });
    const hours = 60 * 60_000;
    expect(expiresAt.getTime()).toBeGreaterThanOrEqual(started + 12 * hours);
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 12 * hours);

    const setPassword = () =>
      request(app).post('/api/v1/auth/reset-password').send({ token: setupToken, password });
    await setPassword().expect(204);
    await setPassword().expect(422);
    await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '192.0.2.21')
      .send({ identifier: email, password })
      .expect(200);
  });

  it('accepts only one concurrent reset and revokes older links and refresh cookies (US-AUTH-03-AC3)', async () => {
    const email = `reset-${randomUUID()}@example.test`;
    const originalPassword = 'original test password';
    const passwords = ['first test password', 'second test password'];
    await prisma.user.create({
      data: {
        email,
        fullName: 'Reset Test Parent',
        role: 'PARENT',
        passwordHash: await hashSecret(originalPassword),
      },
    });
    const signIn = (password: string) =>
      request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '192.0.2.20')
        .send({ identifier: email, password });
    const login = await signIn(originalPassword).expect(200);
    const [cookie] = login.get('Set-Cookie') ?? [];
    const send = jest.spyOn(mailService, 'send').mockResolvedValue(undefined);
    for (let i = 0; i < 2; i += 1) {
      await request(app).post('/api/v1/auth/forgot-password').send({ email }).expect(204);
    }
    expect(send).toHaveBeenCalledTimes(2);
    const tokens = send.mock.calls.map(([, , html]) => html.match(/\?token=([A-Za-z0-9_-]+)/)![1]);
    const reset = (token: string, password: string) =>
      request(app).post('/api/v1/auth/reset-password').send({ token, password });

    const results = await Promise.all(tokens.map((token, index) => reset(token, passwords[index])));
    expect(results.map(({ status }) => status).sort()).toEqual([204, 422]);
    const winner = results.findIndex(({ status }) => status === 204);
    await reset(tokens[winner], originalPassword).expect(422);
    await signIn(originalPassword).expect(401);
    await signIn(passwords[winner]).expect(200);
    await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie.split(';')[0]).expect(401);
  });
});

describe('Auth profile (FR-AUTH-02, FR-NOT-04)', () => {
  const app = createApp();

  afterAll(() => prisma.$disconnect());

  it('preserves both changes when a parent patches different email options concurrently (US-PAR-10-AC2)', async () => {
    const email = `profile-${randomUUID()}@example.test`;
    const password = 'profile test password';
    await prisma.user.create({
      data: {
        email,
        fullName: 'Profile Test Parent',
        role: 'PARENT',
        passwordHash: await hashSecret(password),
      },
    });
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    const bearer = `Bearer ${login.body.accessToken}`;
    const patchPrefs = (emailPrefs: Record<string, boolean>) =>
      request(app)
        .patch('/api/v1/me')
        .set('Authorization', bearer)
        .send({ emailPrefs })
        .expect(200);

    await Promise.all([patchPrefs({ TOPUP_PAID: false }), patchPrefs({ LOW_BALANCE: false })]);

    const profile = await request(app).get('/api/v1/me').set('Authorization', bearer).expect(200);
    expect(profile.body.emailPrefs).toEqual({
      TOPUP_PAID: false,
      LOW_BALANCE: false,
      NEW_REQUEST: true,
      CARD_LOCKED: true,
    });
  });
});

describe('Auth login lockout (FR-AUTH-06)', () => {
  const app = createApp();
  app.set('trust proxy', 'loopback');

  afterAll(() => prisma.$disconnect());

  it('counts five concurrent failures and allows login after the lock expires (US-AUTH-05-AC1, US-AUTH-05-AC2, US-AUTH-05-AC3)', async () => {
    const username = `lockout-${randomUUID()}`;
    const password = 'valid test password';
    const user = await prisma.user.create({
      data: {
        username,
        role: 'CASHIER',
        fullName: 'Login Lockout Test',
        passwordHash: await hashSecret(password),
      },
    });
    const signIn = (value: string) =>
      request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '192.0.2.30')
        .send({ identifier: username, password: value });

    const failures = await Promise.all(Array.from({ length: 5 }, () => signIn('wrong password')));
    expect(failures.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401]);
    const locked = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(locked.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
    const rejected = await signIn(password).expect(422);
    expect(rejected.body.error).toMatchObject({
      code: 'ACCOUNT_LOCKED',
      details: { lockedUntil: locked.lockedUntil?.toISOString() },
    });

    await prisma.user.update({ where: { id: user.id }, data: { lockedUntil: new Date(0) } });
    await signIn(password).expect(200);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      failedLogins: 0,
      lockedUntil: null,
    });
  });
});

describe('Auth sessions in two browser apps', () => {
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => prisma.$disconnect());

  it('refreshes and signs out the parent without changing the admin session in the same browser (US-AUTH-04-AC4)', async () => {
    const parentOrigin = 'http://localhost:3002';
    const adminOrigin = 'http://localhost:3004';
    jest.replaceProperty(config, 'corsOrigins', [parentOrigin, adminOrigin]);
    const app = createApp();
    app.set('trust proxy', 'loopback');
    const browser = request.agent(app);

    const password = 'app session test password';
    const passwordHash = await hashSecret(password);
    const [parent, admin] = await Promise.all(
      (['PARENT', 'ADMIN'] as const).map((role) =>
        prisma.user.create({
          data: {
            email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
            fullName: role,
            role,
            passwordHash,
          },
        }),
      ),
    );
    const signIn = (origin: string, identifier: string | null) =>
      browser
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .set('X-Forwarded-For', '192.0.2.40')
        .send({ identifier, password })
        .expect(200);
    const refresh = (origin: string) => browser.post('/api/v1/auth/refresh').set('Origin', origin);
    const me = (accessToken: string) =>
      browser.get('/api/v1/me').set('Authorization', `Bearer ${accessToken}`).expect(200);

    await signIn(parentOrigin, parent.email);
    await signIn(adminOrigin, admin.email);

    const parentRefresh = await refresh(parentOrigin).expect(200);
    expect((await me(parentRefresh.body.accessToken)).body.id).toBe(parent.id);
    await browser.post('/api/v1/auth/logout').set('Origin', parentOrigin).expect(204, '');
    await refresh(parentOrigin).expect(401);

    const adminRefresh = await refresh(adminOrigin).expect(200);
    expect((await me(adminRefresh.body.accessToken)).body.id).toBe(admin.id);
  });
});
