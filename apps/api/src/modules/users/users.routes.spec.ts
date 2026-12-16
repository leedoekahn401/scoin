import { Prisma } from '@prisma/client';
import { Role, UserStatus } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { verifySecret } from '../../common/utils/hash';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { usersRouter } from './users.routes';

const app = express().use(express.json()).use('/api/v1', usersRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const adminAuth = as('11111111-1111-4111-8111-111111111111', Role.ADMIN);
const managerAuth = as('22222222-2222-4222-8222-222222222222', Role.CAFE_MANAGER);
const accountantAuth = as('33333333-3333-4333-8333-333333333333', Role.ACCOUNTANT);
const cashierAuth = as('44444444-4444-4444-8444-444444444444', Role.CASHIER);
const parentAuth = as('55555555-5555-4555-8555-555555555555', Role.PARENT);

const cashierRow = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  role: Role.CASHIER,
  email: null,
  username: 'cashier1',
  phone: null,
  fullName: 'Phạm Văn Thu',
  status: UserStatus.ACTIVE,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

const accountantRow = {
  id: 'bbbb2222-2222-4222-8222-222222222222',
  role: Role.ACCOUNTANT,
  email: 'accountant@schoolcoin.local',
  username: null,
  phone: '0901234567',
  fullName: 'Trần Văn Kế Toán',
  status: UserStatus.ACTIVE,
  createdAt: new Date('2026-01-02T00:00:00.000Z'),
};

const parentRow = {
  id: 'cccc3333-3333-4333-8333-333333333333',
  role: Role.PARENT,
  email: 'parent@schoolcoin.local',
  username: null,
  phone: '0909999999',
  fullName: 'Nguyễn Phụ Huynh',
  status: UserStatus.ACTIVE,
  createdAt: new Date('2026-01-03T00:00:00.000Z'),
};

beforeEach(() => {
  jest.spyOn(prisma.auditLog, 'create').mockResolvedValue({} as never);
});

afterEach(() => jest.restoreAllMocks());

describe('Admin users routes (FR-ADM-04)', () => {
  describe('authorization', () => {
    it('rejects unauthenticated callers with 401 and non-allowed roles with 403', async () => {
      await request(app).get('/api/v1/admin/users').expect(401);
      await request(app).get('/api/v1/admin/users').set(parentAuth).expect(403);
      await request(app).get('/api/v1/admin/users').set(cashierAuth).expect(403);
      await request(app).get('/api/v1/admin/users').set(accountantAuth).expect(403);
    });
  });

  describe('GET /api/v1/admin/users', () => {
    it('lists staff users for ADMIN with pagination and search', async () => {
      const findMany = jest
        .spyOn(prisma.user, 'findMany')
        .mockResolvedValue([accountantRow] as never);
      const count = jest.spyOn(prisma.user, 'count').mockResolvedValue(1);

      const res = await request(app)
        .get('/api/v1/admin/users?page=1&pageSize=10&search=K%E1%BA%BF')
        .set(adminAuth)
        .expect(200);

      expect(res.body).toEqual({
        items: [
          {
            ...accountantRow,
            createdAt: accountantRow.createdAt.toISOString(),
          },
        ],
        page: 1,
        pageSize: 10,
        total: 1,
      });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            role: { not: Role.PARENT },
            OR: expect.any(Array),
          }),
          skip: 0,
          take: 10,
        }),
      );
      expect(count).toHaveBeenCalledTimes(1);
    });

    it('restricts CAFE_MANAGER listing to cashiers only (US-MGR-04-AC3)', async () => {
      const findMany = jest.spyOn(prisma.user, 'findMany').mockResolvedValue([cashierRow] as never);
      jest.spyOn(prisma.user, 'count').mockResolvedValue(1);

      const res = await request(app).get('/api/v1/admin/users').set(managerAuth).expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ role: Role.CASHIER }),
        }),
      );

      // Asking for a non-cashier role returns an empty page without querying the DB.
      findMany.mockClear();
      const empty = await request(app)
        .get('/api/v1/admin/users?role=ADMIN')
        .set(managerAuth)
        .expect(200);
      expect(empty.body).toEqual({ items: [], page: 1, pageSize: 20, total: 0 });
      expect(findMany).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/admin/users', () => {
    it('lets ADMIN create a non-cashier staff user with hashed password (US-ADM-05-AC1)', async () => {
      const createSpy = jest.spyOn(prisma.user, 'create').mockResolvedValue(accountantRow as never);

      const res = await request(app)
        .post('/api/v1/admin/users')
        .set(adminAuth)
        .send({
          role: Role.ACCOUNTANT,
          fullName: '  Trần Văn Kế Toán  ',
          email: 'Accountant@SchoolCoin.Local',
          phone: '0901234567',
          password: 'Password123',
        })
        .expect(201);

      expect(res.body).toEqual({
        ...accountantRow,
        createdAt: accountantRow.createdAt.toISOString(),
      });
      const createArg = createSpy.mock.calls[0]?.[0];
      expect(createArg?.data).toMatchObject({
        role: Role.ACCOUNTANT,
        fullName: 'Trần Văn Kế Toán',
        email: 'accountant@schoolcoin.local',
        username: null,
        phone: '0901234567',
        status: UserStatus.ACTIVE,
      });
      await expect(verifySecret(createArg!.data.passwordHash, 'Password123')).resolves.toBe(true);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'USER_CREATED',
            entity: 'User',
            entityId: accountantRow.id,
          }),
        }),
      );
    });

    it('lets CAFE_MANAGER create a CASHIER but forbids creating other roles (US-MGR-04-AC1, US-MGR-04-AC2)', async () => {
      jest.spyOn(prisma.user, 'create').mockResolvedValue(cashierRow as never);

      await request(app)
        .post('/api/v1/admin/users')
        .set(managerAuth)
        .send({
          role: Role.CASHIER,
          fullName: 'Phạm Văn Thu',
          username: 'Cashier1',
          password: 'Password123',
        })
        .expect(201);

      const forbiddenRes = await request(app)
        .post('/api/v1/admin/users')
        .set(managerAuth)
        .send({
          role: Role.ACCOUNTANT,
          fullName: 'Kế toán mới',
          email: 'new.acc@schoolcoin.local',
          password: 'Password123',
        })
        .expect(403);
      expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');
    });

    it('validates username/email requirements and maps unique violations to 409 (US-ADM-05-AC2, US-MGR-04-AC5)', async () => {
      const missingUsername = await request(app)
        .post('/api/v1/admin/users')
        .set(adminAuth)
        .send({ role: Role.CASHIER, fullName: 'Thu ngân', password: 'Password123' })
        .expect(400);
      expect(missingUsername.body.error.code).toBe('VALIDATION_FAILED');

      const missingEmail = await request(app)
        .post('/api/v1/admin/users')
        .set(adminAuth)
        .send({ role: Role.ACCOUNTANT, fullName: 'Kế toán', password: 'Password123' })
        .expect(400);
      expect(missingEmail.body.error.code).toBe('VALIDATION_FAILED');

      const p2002Email = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '6.2.1',
        meta: { target: ['email'] },
      });
      jest.spyOn(prisma.user, 'create').mockRejectedValueOnce(p2002Email);
      const dupEmail = await request(app)
        .post('/api/v1/admin/users')
        .set(adminAuth)
        .send({
          role: Role.ACCOUNTANT,
          fullName: 'Trùng email',
          email: 'accountant@schoolcoin.local',
          password: 'Password123',
        })
        .expect(409);
      expect(dupEmail.body.error.code).toBe('EMAIL_TAKEN');

      const p2002Username = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '6.2.1',
        meta: { target: ['username'] },
      });
      jest.spyOn(prisma.user, 'create').mockRejectedValueOnce(p2002Username);
      const dupUsername = await request(app)
        .post('/api/v1/admin/users')
        .set(managerAuth)
        .send({
          role: Role.CASHIER,
          fullName: 'Trùng username',
          username: 'cashier1',
          password: 'Password123',
        })
        .expect(409);
      expect(dupUsername.body.error.code).toBe('USERNAME_TAKEN');
    });
  });

  describe('PATCH /api/v1/admin/users/:id', () => {
    it('400s malformed ids and 404s unknown users', async () => {
      await request(app)
        .patch('/api/v1/admin/users/not-a-uuid')
        .set(adminAuth)
        .send({ fullName: 'Test' })
        .expect(400);

      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(null);
      await request(app)
        .patch(`/api/v1/admin/users/${cashierRow.id}`)
        .set(adminAuth)
        .send({ fullName: 'Test' })
        .expect(404);
    });

    it('lets CAFE_MANAGER deactivate a cashier and revokes active refresh tokens (US-MGR-04-AC4)', async () => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(cashierRow as never);
      jest.spyOn(prisma, '$transaction').mockImplementation(async (work) => work(prisma));
      jest.spyOn(prisma.user, 'update').mockResolvedValue({
        ...cashierRow,
        status: UserStatus.DEACTIVATED,
      } as never);
      const revokeSpy = jest
        .spyOn(prisma.refreshToken, 'updateMany')
        .mockResolvedValue({ count: 2 });

      const res = await request(app)
        .patch(`/api/v1/admin/users/${cashierRow.id}`)
        .set(managerAuth)
        .send({ status: 'DEACTIVATED' })
        .expect(200);

      expect(res.body.status).toBe(UserStatus.DEACTIVATED);
      expect(revokeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: cashierRow.id, revokedAt: null },
        }),
      );
    });

    it('blocks CAFE_MANAGER from modifying non-cashiers or promoting cashiers (US-MGR-04-AC2)', async () => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce(accountantRow as never);
      await request(app)
        .patch(`/api/v1/admin/users/${accountantRow.id}`)
        .set(managerAuth)
        .send({ status: 'DEACTIVATED' })
        .expect(403);

      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce(cashierRow as never);
      await request(app)
        .patch(`/api/v1/admin/users/${cashierRow.id}`)
        .set(managerAuth)
        .send({ role: Role.CAFE_MANAGER })
        .expect(403);
    });

    it('blocks updating PARENT accounts and invalid role-identifier switches', async () => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce(parentRow as never);
      await request(app)
        .patch(`/api/v1/admin/users/${parentRow.id}`)
        .set(adminAuth)
        .send({ fullName: 'Changed' })
        .expect(403);

      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce(accountantRow as never);
      await request(app)
        .patch(`/api/v1/admin/users/${accountantRow.id}`)
        .set(adminAuth)
        .send({ role: Role.CASHIER })
        .expect(400);
    });
  });
});
