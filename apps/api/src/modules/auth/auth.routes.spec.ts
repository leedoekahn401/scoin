import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { authRouter } from './auth.routes';

describe('GET /api/v1/me', () => {
  const app = express().use('/api/v1', authRouter).use(errorHandler);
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

  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwt.accessSecret, {
    expiresIn: '1m',
  });

  afterEach(() => jest.restoreAllMocks());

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

  it('rejects a valid token for a deactivated account', async () => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ ...user, status: 'DEACTIVATED' });
    const response = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});
