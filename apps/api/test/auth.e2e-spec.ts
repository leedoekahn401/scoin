import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { hashSecret } from '../src/common/utils/hash';
import { prisma } from '../src/prisma';

describe('Auth refresh (FR-AUTH-05)', () => {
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
    return { userId: user.id, cookie: header.split(';')[0], accessToken: login.body.accessToken };
  }

  it('rotates a refresh token once when two requests race', async () => {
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

  it('rejects an expired cookie without creating a replacement session', async () => {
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

  it('rolls back rotation for a deactivated account', async () => {
    const session = await signInCashier();
    await prisma.user.update({ where: { id: session.userId }, data: { status: 'DEACTIVATED' } });

    const response = await refresh(session.cookie).expect(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(response.get('Set-Cookie')).toBeUndefined();
    const sessions = await prisma.refreshToken.findMany({ where: { userId: session.userId } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0].revokedAt).toBeNull();
  });
});
