import { RULES } from '@schoolcoin/types';
import cookieParser from 'cookie-parser';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createHash, createHmac } from 'node:crypto';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { hashSecret, verifySecret } from '../../common/utils/hash';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { mailService } from '../notifications/mail.service';
import { authRouter } from './auth.routes';
import { authService } from './auth.service';

const app = express()
  .use(cookieParser())
  .use(express.json())
  .use('/api/v1', authRouter)
  .use(errorHandler)
  .set('trust proxy', 'loopback'); // X-Forwarded-For gives a test its own sign-in rate limit
const user = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'CASHIER',
  email: null,
  username: 'cashier1',
  phone: null,
  fullName: 'Demo Cashier',
  status: 'ACTIVE',
  passwordHash: 'database-only-value',
  failedLogins: 0,
  mustChangePassword: false,
  lockedUntil: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  emailPrefs: null,
} as const;

afterEach(() => jest.restoreAllMocks());

function mockAccountTransaction(account: object) {
  jest.spyOn(prisma, '$queryRaw').mockResolvedValue([account]);
  return jest.spyOn(prisma, '$transaction').mockImplementation(async (work) => work(prisma));
}

describe('GET /api/v1/me', () => {
  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwt.accessSecret, {
    expiresIn: '1m',
  });

  it('returns the signed-in profile without internal account fields', async () => {
    const lookup = jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(user);
    await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(200, {
      id: user.id,
      role: user.role,
      email: null,
      username: user.username,
      phone: null,
      fullName: user.fullName,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
      emailPrefs: null,
    });

    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ where: { id: user.id } }));
  });

  it('rejects a request without a token before querying the database', async () => {
    const lookup = jest.spyOn(prisma.user, 'findUnique');
    const response = await request(app).get('/api/v1/me').expect(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('rejects a valid token for a deactivated account (US-ADM-05-AC3, US-MGR-04-AC4)', async () => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ ...user, status: 'DEACTIVATED' });
    const response = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('PATCH /api/v1/me', () => {
  const path = '/api/v1/me';
  const parent = { ...user, role: 'PARENT', email: 'parent@example.test', username: null } as const;
  const bearer = (role: string) =>
    `Bearer ${jwt.sign({ sub: user.id, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`;

  it('updates only approved fields on the signed-in account and returns the profile (US-AUTH-06-AC1)', async () => {
    mockAccountTransaction(parent);
    const update = jest
      .spyOn(prisma.user, 'update')
      .mockResolvedValue({ ...parent, fullName: 'New Name' });
    const response = await request(app)
      .patch(path)
      .set('Authorization', bearer(parent.role))
      .send({ fullName: ' New Name ', phone: '  ', role: 'ADMIN', id: 'other-user' })
      .expect(200);

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: parent.id },
        data: { fullName: 'New Name', phone: null },
      }),
    );
    expect(response.body).toEqual({
      id: parent.id,
      role: parent.role,
      email: parent.email,
      username: null,
      phone: null,
      fullName: 'New Name',
      status: 'ACTIVE',
      createdAt: parent.createdAt.toISOString(),
      emailPrefs: null,
    });
  });

  it.each([
    { label: 'defaults', stored: null, lowBalance: true },
    {
      label: 'stored options',
      stored: { TOPUP_PAID: true, LOW_BALANCE: false, NEW_REQUEST: true, CARD_LOCKED: true },
      lowBalance: false,
    },
  ])(
    'merges a partial email update with $label (US-PAR-10-AC2)',
    async ({ stored, lowBalance }) => {
      const emailPrefs = {
        TOPUP_PAID: false,
        LOW_BALANCE: lowBalance,
        NEW_REQUEST: true,
        CARD_LOCKED: true,
      };
      mockAccountTransaction({ ...parent, emailPrefs: stored });
      const update = jest.spyOn(prisma.user, 'update').mockResolvedValue({ ...parent, emailPrefs });
      const response = await request(app)
        .patch(path)
        .set('Authorization', bearer(parent.role))
        .send({ emailPrefs: { TOPUP_PAID: false } })
        .expect(200);

      expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { emailPrefs } }));
      expect(response.body.emailPrefs).toEqual(emailPrefs);
    },
  );

  it('rejects email preferences for a non-parent before updating the account', async () => {
    mockAccountTransaction(user);
    const update = jest.spyOn(prisma.user, 'update');
    await request(app)
      .patch(path)
      .set('Authorization', bearer(user.role))
      .send({ emailPrefs: { CARD_LOCKED: false } })
      .expect(403);
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects invalid input or missing authentication before querying the database', async () => {
    const transaction = jest.spyOn(prisma, '$transaction');
    await request(app).patch(path).send({ fullName: 'Name' }).expect(401);
    await request(app)
      .patch(path)
      .set('Authorization', bearer(parent.role))
      .send({ fullName: '  ' })
      .expect(400);
    await request(app)
      .patch(path)
      .set('Authorization', bearer(parent.role))
      .send({ emailPrefs: { LOW_BALANCE: 'false' } })
      .expect(400);
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/auth/login', () => {
  const password = 'demo password';
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await hashSecret(password);
  });

  it.each([
    {
      role: 'CASHIER',
      identifier: ' Cashier1 ',
      email: null,
      username: 'cashier1',
      idleMinutes: 12 * 60,
    },
    {
      role: 'PARENT',
      identifier: ' Parent@example.test ',
      email: 'parent@example.test',
      username: null,
      idleMinutes: 30 * 24 * 60,
    },
    ...(['CAFE_MANAGER', 'ACCOUNTANT', 'ADMIN'] as const).map((role) => ({
      role,
      identifier: 'staff@example.test',
      email: 'staff@example.test',
      username: null,
      idleMinutes: 30,
    })),
  ] as const)('issues a session for $role (US-AUTH-01-AC1, US-AUTH-04-AC1)', async (account) => {
    const { role, identifier, email, username, idleMinutes } = account;
    mockAccountTransaction({ ...user, role, email, username, passwordHash });
    const lookup = jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({
      ...user,
      role,
      email,
      username,
      passwordHash,
    });
    const createRefresh = jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({
      id: user.id,
      userId: user.id,
      tokenHash: '',
      expiresAt: user.createdAt,
      createdAt: user.createdAt,
      revokedAt: null,
    });

    const now = Date.now();
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '192.0.2.10')
      .send({ identifier, password })
      .expect(200);

    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: email ? { email, role: { not: 'CASHIER' } } : { username, role: 'CASHIER' },
      }),
    );
    expect(response.body).toEqual({
      accessToken: expect.any(String),
      expiresIn: 900,
      user: {
        id: user.id,
        role,
        email,
        username,
        phone: null,
        fullName: user.fullName,
        status: 'ACTIVE',
        createdAt: user.createdAt.toISOString(),
        emailPrefs: null,
      },
    });
    expect(jwt.verify(response.body.accessToken, config.jwt.accessSecret)).toMatchObject({
      sub: user.id,
      role,
    });
    await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${response.body.accessToken}`)
      .expect(200, response.body.user);

    const [cookie] = response.get('Set-Cookie') ?? [];
    expect(cookie).toEqual(expect.stringMatching(/^refresh_token=[\w-]+;/));
    expect(cookie).toContain('Path=/api/v1/auth');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    const refreshToken = cookie.split(';')[0].slice('refresh_token='.length);
    const expectedHash = createHmac('sha256', config.jwt.refreshSecret)
      .update(refreshToken)
      .digest('hex');
    expect(createRefresh).toHaveBeenCalledWith({
      data: { userId: user.id, tokenHash: expectedHash, expiresAt: expect.any(Date) },
    });
    const expiresAt = createRefresh.mock.calls[0][0].data.expiresAt as Date;
    const ttl = idleMinutes * 60_000;
    expect(expiresAt.getTime()).toBeGreaterThanOrEqual(now + ttl);
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + ttl);
  });

  it('persists the failed attempt without issuing a session (US-AUTH-01-AC2)', async () => {
    const account = { ...user, passwordHash, failedLogins: 2 };
    mockAccountTransaction(account);
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(account);
    const update = jest.spyOn(prisma.user, 'update').mockResolvedValue(account);
    const createRefresh = jest.spyOn(prisma.refreshToken, 'create');
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: user.username, password: 'wrong password' })
      .expect(401);

    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(response.get('Set-Cookie')).toBeUndefined();
    expect(createRefresh).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      where: { id: account.id },
      data: { failedLogins: 3, lockedUntil: null },
    });
  });

  it('answers an unknown account exactly like a wrong password (US-AUTH-01-AC3)', async () => {
    const account = { ...user, passwordHash };
    mockAccountTransaction(account);
    jest.spyOn(prisma.user, 'update').mockResolvedValue(account);
    const signIn = () =>
      request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '192.0.2.10')
        .send({ identifier: user.username, password: 'wrong password' })
        .expect(401);

    jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce(account);
    const wrongPassword = await signIn();
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce(null);
    const unknown = await signIn();

    expect(unknown.body).toEqual(wrongPassword.body);
  });

  it('locks for 15 minutes on the fifth wrong password (US-AUTH-05-AC1)', async () => {
    const account = { ...user, passwordHash, failedLogins: RULES.LOGIN_MAX_ATTEMPTS - 1 };
    mockAccountTransaction(account);
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(account);
    const update = jest.spyOn(prisma.user, 'update').mockResolvedValue(account);
    const started = Date.now();
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: user.username, password: 'wrong password' })
      .expect(401);

    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: expect.any(Date) },
    });
    const expiry = update.mock.calls[0][0].data.lockedUntil as Date;
    expect(expiry.getTime()).toBeGreaterThanOrEqual(started + 15 * 60_000);
    expect(expiry.getTime()).toBeLessThanOrEqual(Date.now() + 15 * 60_000);
  });

  it('rejects a correct password if a concurrent attempt has locked the account (US-AUTH-05-AC2)', async () => {
    const lockedUntil = new Date(Date.now() + 15 * 60_000);
    mockAccountTransaction({ ...user, passwordHash, lockedUntil });
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ ...user, passwordHash });
    const update = jest.spyOn(prisma.user, 'update');
    const createRefresh = jest.spyOn(prisma.refreshToken, 'create');
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: user.username, password })
      .expect(422);

    expect(response.body.error).toMatchObject({
      code: 'ACCOUNT_LOCKED',
      details: { lockedUntil: lockedUntil.toISOString() },
    });
    expect(update).not.toHaveBeenCalled();
    expect(createRefresh).not.toHaveBeenCalled();
  });

  it('allows a correct password after the lock expires and clears the counter (US-AUTH-05-AC3)', async () => {
    const account = { ...user, passwordHash, failedLogins: 2, lockedUntil: new Date(0) };
    mockAccountTransaction(account);
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(account);
    const update = jest.spyOn(prisma.user, 'update').mockResolvedValue(account);
    jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({
      id: user.id,
      userId: user.id,
      tokenHash: '',
      expiresAt: user.createdAt,
      createdAt: user.createdAt,
      revokedAt: null,
    });

    await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: user.username, password })
      .expect(200);
    expect(update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null },
    });
  });

  it('rejects a blank identifier before looking up a user', async () => {
    const lookup = jest.spyOn(prisma.user, 'findUnique');
    await request(app).post('/api/v1/auth/login').send({ identifier: ' ', password }).expect(400);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/auth/refresh', () => {
  const cookie = `refresh_token=${'a'.repeat(43)}`;

  it('replaces the cookie and rejects reuse of the original token (US-AUTH-04-AC3)', async () => {
    const transaction = mockAccountTransaction(user);
    const revoke = jest
      .spyOn(prisma.refreshToken, 'updateMany')
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    jest.spyOn(prisma.refreshToken, 'findUnique').mockResolvedValue({
      id: user.id,
      userId: user.id,
      tokenHash: '',
      expiresAt: user.createdAt,
      createdAt: user.createdAt,
      revokedAt: null,
    });
    const create = jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({
      id: user.id,
      userId: user.id,
      tokenHash: '',
      expiresAt: user.createdAt,
      createdAt: user.createdAt,
      revokedAt: null,
    });

    const response = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .expect(200);
    expect(response.body).toEqual({ accessToken: expect.any(String) });
    expect(jwt.verify(response.body.accessToken, config.jwt.accessSecret)).toMatchObject({
      sub: user.id,
      role: user.role,
    });
    const [newCookie] = response.get('Set-Cookie') ?? [];
    expect(newCookie).toContain('HttpOnly');
    expect(newCookie).not.toContain(cookie);
    expect(revoke).toHaveBeenCalledWith({
      where: {
        tokenHash: createHmac('sha256', config.jwt.refreshSecret)
          .update('a'.repeat(43))
          .digest('hex'),
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      data: { revokedAt: expect.any(Date) },
    });

    const reused = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .expect(401);
    expect(reused.body.error.code).toBe('UNAUTHENTICATED');
    expect(reused.get('Set-Cookie')).toBeUndefined();
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each(['', 'refresh_token=invalid'])(
    'rejects missing or malformed cookies before opening a transaction (%s)',
    async (value) => {
      const transaction = jest.spyOn(prisma, '$transaction');
      const response = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', value)
        .expect(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
      expect(transaction).not.toHaveBeenCalled();
    },
  );
});

describe('POST /api/v1/auth/logout', () => {
  it('revokes the token from the cookie and clears it without a bearer token', async () => {
    const token = 'a'.repeat(43);
    const revoke = jest.spyOn(prisma.refreshToken, 'updateMany').mockResolvedValue({ count: 1 });
    const response = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `refresh_token=${token}`)
      .expect(204, '');

    expect(revoke).toHaveBeenCalledWith({
      where: {
        tokenHash: createHmac('sha256', config.jwt.refreshSecret).update(token).digest('hex'),
        revokedAt: null,
      },
      data: { revokedAt: expect.any(Date) },
    });
    const [cookie] = response.get('Set-Cookie') ?? [];
    expect(cookie).toMatch(/^refresh_token=;/);
    expect(cookie).toContain('Path=/api/v1/auth');
    expect(cookie).toContain('Expires=Thu, 01 Jan 1970');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
  });

  it.each(['', 'refresh_token=invalid'])(
    'clears the cookie without touching the database when it is missing or malformed (%s)',
    async (value) => {
      const revoke = jest.spyOn(prisma.refreshToken, 'updateMany');
      const response = await request(app)
        .post('/api/v1/auth/logout')
        .set('Cookie', value)
        .expect(204, '');

      expect(response.get('Set-Cookie')?.[0]).toMatch(/^refresh_token=;/);
      expect(revoke).not.toHaveBeenCalled();
    },
  );
});

describe('Auth cookies across browser apps', () => {
  const parentOrigin = 'http://localhost:3002';
  const adminOrigin = 'http://localhost:3004';

  beforeEach(() => {
    jest.replaceProperty(config, 'corsOrigins', [parentOrigin, adminOrigin]);
  });

  it('isolates login, refresh and logout in one cookie jar', async () => {
    const parentToken = 'p'.repeat(43);
    const adminToken = 'a'.repeat(43);
    const nextParentToken = 'n'.repeat(43);
    const expires = new Date(Date.now() + 60 * 60_000);
    const browser = request.agent(app);
    jest.spyOn(authService, 'login').mockImplementation(async ({ identifier }) => {
      const isParent = identifier === 'parent@example.test';
      const role = isParent ? 'PARENT' : 'ADMIN';
      return {
        result: {
          accessToken: `${role}-access`,
          expiresIn: 900,
          user: {
            id: user.id,
            role,
            email: identifier,
            username: null,
            phone: null,
            fullName: user.fullName,
            status: user.status,
            emailPrefs: null,
            createdAt: user.createdAt.toISOString(),
          },
        },
        refreshToken: isParent ? parentToken : adminToken,
        refreshExpiresAt: expires,
      };
    });
    const refresh = jest.spyOn(authService, 'refresh').mockImplementation(async (token) => ({
      result: { accessToken: token === parentToken ? 'parent-new-access' : 'admin-new-access' },
      refreshToken: token === parentToken ? nextParentToken : adminToken,
      refreshExpiresAt: expires,
    }));
    const logout = jest.spyOn(authService, 'logout').mockResolvedValue(undefined);
    const signIn = (origin: string, identifier: string) =>
      browser
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .send({ identifier, password: 'test password' })
        .expect(200);

    const [parentCookie] =
      (await signIn(parentOrigin, 'parent@example.test')).get('Set-Cookie') ?? [];
    const [adminCookie] = (await signIn(adminOrigin, 'admin@example.test')).get('Set-Cookie') ?? [];
    const [parentName] = parentCookie.split('=');
    const [adminName] = adminCookie.split('=');
    expect(parentName).toMatch(/^refresh_token_/);
    expect(adminName).toMatch(/^refresh_token_/);
    expect(parentName).not.toBe(adminName);

    const parentRefresh = await browser
      .post('/api/v1/auth/refresh')
      .set('Origin', parentOrigin)
      .expect(200, { accessToken: 'parent-new-access' });
    expect(refresh).toHaveBeenNthCalledWith(1, parentToken);
    expect(parentRefresh.get('Set-Cookie')?.[0]).toContain(`${parentName}=${nextParentToken};`);

    const parentLogout = await browser
      .post('/api/v1/auth/logout')
      .set('Origin', parentOrigin)
      .expect(204, '');
    expect(logout).toHaveBeenCalledWith(nextParentToken);
    expect(parentLogout.get('Set-Cookie')?.[0]).toMatch(new RegExp(`^${parentName}=;`));

    await browser
      .post('/api/v1/auth/refresh')
      .set('Origin', adminOrigin)
      .expect(200, { accessToken: 'admin-new-access' });
    expect(refresh).toHaveBeenNthCalledWith(2, adminToken);
  });

  it('does not fall back to the previous shared cookie for a browser app', async () => {
    const transaction = jest.spyOn(prisma, '$transaction');
    await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', parentOrigin)
      .set('Cookie', `refresh_token=${'a'.repeat(43)}`)
      .expect(401);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects an unconfigured origin before calling AuthService', async () => {
    const refresh = jest.spyOn(authService, 'refresh');
    await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://unconfigured.example.test')
      .expect(403);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/auth/change-password', () => {
  const path = '/api/v1/auth/change-password';
  const currentPassword = 'temporary password';
  const newPassword = 'replacement password';
  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwt.accessSecret, {
    expiresIn: '1m',
  });
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await hashSecret(currentPassword);
  });

  it('changes only the signed-in account and clears its temporary-password flag', async () => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ ...user, passwordHash });
    const update = jest.spyOn(prisma.user, 'updateMany').mockResolvedValue({ count: 1 });

    await request(app)
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword, newPassword, userId: 'other-user' })
      .expect(204, '');

    const { where, data } = update.mock.calls[0][0];
    expect(where).toEqual({ id: user.id, status: 'ACTIVE', passwordHash });
    expect(data.mustChangePassword).toBe(false);
    expect(await verifySecret(data.passwordHash as string, newPassword)).toBe(true);
  });

  it.each([
    { current: 'wrong password', newValue: newPassword, status: 401, error: 'INVALID_CREDENTIALS' },
    { current: currentPassword, newValue: 'short', status: 400, error: 'VALIDATION_FAILED' },
    {
      current: currentPassword,
      newValue: currentPassword,
      status: 400,
      error: 'VALIDATION_FAILED',
    },
  ])(
    'rejects invalid password input with $error before updating (US-AUTH-06-AC3)',
    async ({ current, newValue, status, error }) => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ ...user, passwordHash });
      const update = jest.spyOn(prisma.user, 'updateMany');
      const response = await request(app)
        .post(path)
        .set('Authorization', `Bearer ${token}`)
        .send({ currentPassword: current, newPassword: newValue })
        .expect(status);
      expect(response.body.error.code).toBe(error);
      expect(update).not.toHaveBeenCalled();
    },
  );

  it('requires authentication before checking the current password', async () => {
    const lookup = jest.spyOn(prisma.user, 'findUnique');
    await request(app).post(path).send({ currentPassword, newPassword }).expect(401);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/auth/forgot-password', () => {
  const path = '/api/v1/auth/forgot-password';
  const email = 'account@example.test';
  const resetRecord = {
    id: user.id,
    userId: user.id,
    tokenHash: '',
    expiresAt: user.createdAt,
    usedAt: null,
    createdAt: user.createdAt,
  };

  it.each(['PARENT', 'ADMIN'] as const)(
    'stores a token hash and emails the %s reset link (US-AUTH-03-AC1, US-AUTH-03-AC2)',
    async (role) => {
      const lookup = jest
        .spyOn(prisma.user, 'findUnique')
        .mockResolvedValue({ ...user, role, email });
      const create = jest.spyOn(prisma.passwordResetToken, 'create').mockResolvedValue(resetRecord);
      const send = jest.spyOn(mailService, 'send').mockResolvedValue(undefined);

      const now = Date.now();
      await request(app)
        .post(path)
        .send({ email: ` ${email.toUpperCase()} ` })
        .expect(204, '');
      expect(lookup).toHaveBeenCalledWith(
        expect.objectContaining({ where: { email, status: 'ACTIVE' } }),
      );
      expect(send).toHaveBeenCalledWith(email, expect.any(String), expect.any(String));
      const link = new URL(send.mock.calls[0][2].match(/href="([^"]+)"/)![1]);
      const token = link.searchParams.get('token')!;
      const appUrl = role === 'PARENT' ? config.appUrls.parent : config.appUrls.admin;
      expect(link.origin).toBe(new URL(appUrl).origin);
      expect(link.pathname).toBe('/reset-password');
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const { data } = create.mock.calls[0][0];
      expect(data).toEqual({
        userId: user.id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: expect.any(Date),
      });
      expect(new Date(data.expiresAt).getTime()).toBeGreaterThanOrEqual(now + 30 * 60_000);
      expect(new Date(data.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
    },
  );

  it('returns the same 204 for an unknown or inactive email without sending mail (US-AUTH-03-AC1)', async () => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(null);
    const create = jest.spyOn(prisma.passwordResetToken, 'create');
    const send = jest.spyOn(mailService, 'send');

    await request(app).post(path).send({ email }).expect(204, '');
    expect(create).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('removes the undelivered token without changing the public response', async () => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ ...user, email });
    const create = jest.spyOn(prisma.passwordResetToken, 'create').mockResolvedValue(resetRecord);
    const remove = jest
      .spyOn(prisma.passwordResetToken, 'deleteMany')
      .mockResolvedValue({ count: 1 });
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(mailService, 'send').mockRejectedValue(new Error('SMTP unavailable'));

    await request(app).post(path).send({ email }).expect(204, '');
    expect(remove).toHaveBeenCalledWith({
      where: { tokenHash: create.mock.calls[0][0].data.tokenHash, usedAt: null },
    });
    expect(log).toHaveBeenCalledWith('[auth] Could not send password reset email');
  });

  it('rejects an invalid email before looking up an account', async () => {
    const lookup = jest.spyOn(prisma.user, 'findUnique');
    await request(app).post(path).send({ email: 'not-an-email' }).expect(400);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/auth/reset-password', () => {
  const path = '/api/v1/auth/reset-password';
  const token = 'a'.repeat(43);
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const password = 'replacement password';
  const reset = {
    id: user.id,
    userId: user.id,
    tokenHash,
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    usedAt: null,
    createdAt: user.createdAt,
  };

  it('consumes the token, stores a new hash and revokes the other recovery links and refresh sessions (US-AUTH-03-AC3)', async () => {
    mockAccountTransaction(user);
    const lookup = jest.spyOn(prisma.passwordResetToken, 'findUnique').mockResolvedValue(reset);
    const consume = jest
      .spyOn(prisma.passwordResetToken, 'updateMany')
      .mockResolvedValue({ count: 1 });
    const update = jest.spyOn(prisma.user, 'update').mockResolvedValue(user);
    const revoke = jest.spyOn(prisma.refreshToken, 'updateMany').mockResolvedValue({ count: 1 });

    await request(app).post(path).send({ token, password }).expect(204, '');
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ where: { tokenHash } }));
    expect(consume).toHaveBeenNthCalledWith(1, {
      where: { tokenHash, usedAt: null, expiresAt: { gt: expect.any(Date) } },
      data: { usedAt: expect.any(Date) },
    });
    const { where, data } = update.mock.calls[0][0];
    expect(where).toEqual({ id: user.id });
    expect(data).toMatchObject({ mustChangePassword: false, failedLogins: 0, lockedUntil: null });
    expect(await verifySecret(data.passwordHash as string, password)).toBe(true);
    expect(consume).toHaveBeenNthCalledWith(2, {
      where: { userId: user.id, usedAt: null },
      data: { usedAt: expect.any(Date) },
    });
    expect(revoke).toHaveBeenCalledWith({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it.each([
    { label: 'unknown', record: null },
    { label: 'expired', record: { ...reset, expiresAt: new Date(0) } },
    { label: 'used', record: { ...reset, usedAt: user.createdAt } },
  ])('rejects a $label token (US-AUTH-02-AC3, US-AUTH-03-AC4)', async ({ record }) => {
    jest.spyOn(prisma.passwordResetToken, 'findUnique').mockResolvedValue(record);
    const transaction = jest.spyOn(prisma, '$transaction');
    const response = await request(app).post(path).send({ token, password }).expect(422);
    expect(response.body.error.code).toBe('RESET_TOKEN_INVALID');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a token consumed while the password is being hashed', async () => {
    mockAccountTransaction(user);
    jest.spyOn(prisma.passwordResetToken, 'findUnique').mockResolvedValue(reset);
    jest.spyOn(prisma.passwordResetToken, 'updateMany').mockResolvedValue({ count: 0 });
    const update = jest.spyOn(prisma.user, 'update');
    const response = await request(app).post(path).send({ token, password }).expect(422);
    expect(response.body.error.code).toBe('RESET_TOKEN_INVALID');
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects a short password before querying the token', async () => {
    const lookup = jest.spyOn(prisma.passwordResetToken, 'findUnique');
    await request(app).post(path).send({ token, password: 'short' }).expect(400);
    expect(lookup).not.toHaveBeenCalled();
  });
});
