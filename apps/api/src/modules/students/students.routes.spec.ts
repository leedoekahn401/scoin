import { CardStatus, LedgerType, Prisma } from '@prisma/client';
import { Role } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { verifySecret } from '../../common/utils/hash';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { studentsRouter } from './students.routes';

const app = express().use(express.json()).use('/api/v1', studentsRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const adminAuth = as('11111111-1111-4111-8111-111111111111', Role.ADMIN);
const managerAuth = as('22222222-2222-4222-8222-222222222222', Role.CAFE_MANAGER);
const accountantAuth = as('33333333-3333-4333-8333-333333333333', Role.ACCOUNTANT);
const parentAuth = as('44444444-4444-4444-8444-444444444444', Role.PARENT);

const studentRow = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  studentCode: 'HS0001',
  fullName: 'Nguyễn Minh Khang',
  className: '7A1',
  photoUrl: null,
  active: true,
  pinHash: '$argon2id$hashed',
  pinLockedUntil: null as Date | null,
  dailyLimitCredits: 40,
  lowBalanceThreshold: 20,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

const walletId = 'bbbb2222-2222-4222-8222-222222222222';
const cardId = 'cccc3333-3333-4333-8333-333333333333';
const parentId = 'dddd4444-4444-4444-8444-444444444444';

beforeEach(() => {
  jest.spyOn(prisma.auditLog, 'create').mockResolvedValue({} as never);
});

afterEach(() => jest.restoreAllMocks());

describe('Admin students routes (FR-ADM-01, FR-ADM-03)', () => {
  describe('authorization', () => {
    it('rejects unauthenticated callers with 401 and roles outside the matrix with 403', async () => {
      await request(app).get('/api/v1/admin/students').expect(401);
      await request(app).get('/api/v1/admin/students').set(parentAuth).expect(403);
      await request(app).get('/api/v1/admin/students').set(managerAuth).expect(403);
      // An accountant may look students up for finance screens, but not manage them.
      await request(app).post('/api/v1/admin/students').set(accountantAuth).send({}).expect(403);
    });
  });

  describe('GET /api/v1/admin/students', () => {
    it('lists paginated students with balance, cardStatus, parentCount and filters', async () => {
      const findMany = jest.spyOn(prisma.student, 'findMany').mockResolvedValue([
        {
          ...studentRow,
          wallet: { balanceCredits: 120 },
          cards: [{ status: CardStatus.ACTIVE }],
          _count: { parents: 2 },
        },
      ] as never);
      jest.spyOn(prisma.student, 'count').mockResolvedValue(1);

      const res = await request(app)
        .get('/api/v1/admin/students?page=1&pageSize=25&className=7A1&active=true&search=Khang')
        .set(adminAuth)
        .expect(200);

      expect(res.body).toEqual({
        items: [
          {
            id: studentRow.id,
            studentCode: 'HS0001',
            fullName: 'Nguyễn Minh Khang',
            className: '7A1',
            photoUrl: null,
            active: true,
            hasPin: true,
            pinLockedUntil: null,
            dailyLimitCredits: 40,
            lowBalanceThreshold: 20,
            createdAt: studentRow.createdAt.toISOString(),
            balanceCredits: 120,
            cardStatus: CardStatus.ACTIVE,
            parentCount: 2,
          },
        ],
        page: 1,
        pageSize: 25,
        total: 1,
      });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            className: '7A1',
            active: true,
            OR: expect.any(Array),
          }),
        }),
      );
    });
  });

  describe('POST /api/v1/admin/students', () => {
    it('creates a student with a 0-credit wallet and maps duplicate studentCode to 409 (US-ADM-01-AC1, US-ADM-01-AC2)', async () => {
      const createSpy = jest
        .spyOn(prisma.student, 'create')
        .mockResolvedValueOnce({ ...studentRow, pinHash: null } as never);

      const res = await request(app)
        .post('/api/v1/admin/students')
        .set(adminAuth)
        .send({
          studentCode: 'hs0001',
          fullName: '  Nguyễn Minh Khang  ',
          className: '7A1',
        })
        .expect(201);

      expect(res.body).toMatchObject({
        id: studentRow.id,
        studentCode: 'HS0001',
        hasPin: false,
      });
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            studentCode: 'HS0001',
            fullName: 'Nguyễn Minh Khang',
            className: '7A1',
            photoUrl: null,
            wallet: { create: {} },
          }),
        }),
      );

      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '6.19.3',
        meta: { target: ['studentCode'] },
      });
      jest.spyOn(prisma.student, 'create').mockRejectedValueOnce(p2002);

      const dup = await request(app)
        .post('/api/v1/admin/students')
        .set(adminAuth)
        .send({ studentCode: 'HS0001', fullName: 'Trùng mã', className: '7A1' })
        .expect(409);
      expect(dup.body.error.code).toBe('STUDENT_CODE_TAKEN');
    });
  });

  describe('POST /api/v1/admin/students/import', () => {
    it('skips header row and returns per-row results (US-ADM-01-AC3)', async () => {
      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '6.19.3',
        meta: { target: ['studentCode'] },
      });
      jest
        .spyOn(prisma.student, 'create')
        .mockResolvedValueOnce({ ...studentRow, studentCode: 'HS0010', pinHash: null } as never)
        .mockRejectedValueOnce(p2002);

      const csv = [
        'studentCode,fullName,className,photoUrl',
        'hs0010,Lê Văn Mới,7A1',
        'HS0001,Trùng Mã,7A1',
        'HS0011,,7A1',
      ].join('\n');

      const res = await request(app)
        .post('/api/v1/admin/students/import')
        .set(adminAuth)
        .send({ csv })
        .expect(201);

      expect(res.body).toEqual({
        created: 1,
        rows: [
          { line: 2, studentCode: 'HS0010', ok: true },
          { line: 3, studentCode: 'HS0001', ok: false, error: 'Student code already exists' },
          { line: 4, studentCode: 'HS0011', ok: false, error: expect.any(String) },
        ],
      });
    });
  });

  describe('GET /api/v1/admin/students/:id & /transactions', () => {
    it('returns student detail with wallet, cards, and parents', async () => {
      await request(app).get('/api/v1/admin/students/bad-id').set(adminAuth).expect(400);

      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce(null);
      await request(app).get(`/api/v1/admin/students/${studentRow.id}`).set(adminAuth).expect(404);

      const issuedAt = new Date('2026-01-05T00:00:00.000Z');
      const linkedAt = new Date('2026-01-04T00:00:00.000Z');
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        ...studentRow,
        wallet: { id: walletId, studentId: studentRow.id, balanceCredits: 75 },
        cards: [
          {
            id: cardId,
            studentId: studentRow.id,
            code: 'DEMOKHANG7A1CARD',
            status: CardStatus.ACTIVE,
            issuedAt,
            issuedById: '11111111-1111-4111-8111-111111111111',
          },
        ],
        parents: [
          {
            linkedAt,
            parent: {
              id: parentId,
              fullName: 'Nguyễn Văn An',
              email: 'parent.an@schoolcoin.local',
              phone: '0901000001',
            },
          },
        ],
      } as never);

      const res = await request(app)
        .get(`/api/v1/admin/students/${studentRow.id}`)
        .set(adminAuth)
        .expect(200);

      expect(res.body).toMatchObject({
        id: studentRow.id,
        wallet: { id: walletId, studentId: studentRow.id, balanceCredits: 75 },
        cards: [{ id: cardId, code: 'DEMOKHANG7A1CARD', issuedAt: issuedAt.toISOString() }],
        parents: [{ id: parentId, fullName: 'Nguyễn Văn An', linkedAt: linkedAt.toISOString() }],
        invites: [],
      });
    });

    it('returns paginated wallet transactions with order items and BigInt ids as strings', async () => {
      jest
        .spyOn(prisma.student, 'findUnique')
        .mockResolvedValue({ wallet: { id: walletId } } as never);
      const createdAt = new Date('2026-01-10T03:00:00.000Z');
      const orderId = 'eeee5555-5555-4555-8555-555555555555';
      jest.spyOn(prisma.ledgerEntry, 'findMany').mockResolvedValue([
        {
          id: 42n,
          walletId,
          amountCredits: -30,
          balanceAfter: 70,
          createdAt,
          transaction: {
            type: LedgerType.PURCHASE,
            refType: 'ORDER',
            refId: orderId,
            actorId: 'cashier-1',
            note: null,
            actor: { fullName: 'Phạm Văn Thu' },
          },
        },
      ] as never);
      jest.spyOn(prisma.ledgerEntry, 'count').mockResolvedValue(1);
      jest.spyOn(prisma.orderItem, 'findMany').mockResolvedValue([
        {
          id: 'item-1',
          orderId,
          menuItemId: 'menu-1',
          nameSnapshot: 'Cơm gà',
          unitPriceCredits: 30,
          quantity: 1,
        },
      ] as never);

      const res = await request(app)
        .get(`/api/v1/admin/students/${studentRow.id}/transactions?page=1&pageSize=20`)
        .set(adminAuth)
        .expect(200);

      expect(res.body).toEqual({
        items: [
          {
            id: '42',
            walletId,
            type: LedgerType.PURCHASE,
            amountCredits: -30,
            balanceAfter: 70,
            refType: 'ORDER',
            refId: orderId,
            actorId: 'cashier-1',
            note: null,
            createdAt: createdAt.toISOString(),
            actorName: 'Phạm Văn Thu',
            items: [
              {
                id: 'item-1',
                orderId,
                menuItemId: 'menu-1',
                nameSnapshot: 'Cơm gà',
                unitPriceCredits: 30,
                quantity: 1,
              },
            ],
          },
        ],
        page: 1,
        pageSize: 20,
        total: 1,
      });
    });
  });

  describe('PATCH /api/v1/admin/students/:id & PUT /pin', () => {
    it('enforces BR-14 (balance must be 0 to deactivate) (US-ADM-01-AC4)', async () => {
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        ...studentRow,
        wallet: { balanceCredits: 25 },
      } as never);

      const blocked = await request(app)
        .patch(`/api/v1/admin/students/${studentRow.id}`)
        .set(adminAuth)
        .send({ active: false })
        .expect(422);
      expect(blocked.body.error).toMatchObject({
        code: 'STUDENT_HAS_BALANCE',
        details: { balance: 25 },
      });

      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        ...studentRow,
        wallet: { balanceCredits: 0 },
      } as never);
      jest
        .spyOn(prisma.student, 'update')
        .mockResolvedValueOnce({ ...studentRow, active: false } as never);

      const ok = await request(app)
        .patch(`/api/v1/admin/students/${studentRow.id}`)
        .set(adminAuth)
        .send({ active: false })
        .expect(200);
      expect(ok.body.active).toBe(false);
    });

    it('hashes the 4-digit PIN, clears lockout, and returns 204 (US-ADM-03-AC1, US-ADM-03-AC2)', async () => {
      await request(app)
        .put(`/api/v1/admin/students/${studentRow.id}/pin`)
        .set(adminAuth)
        .send({ pin: '12ab' })
        .expect(400);

      jest.spyOn(prisma.student, 'findUnique').mockResolvedValue({ id: studentRow.id } as never);
      const updateSpy = jest.spyOn(prisma.student, 'update').mockResolvedValue(studentRow as never);

      await request(app)
        .put(`/api/v1/admin/students/${studentRow.id}/pin`)
        .set(adminAuth)
        .send({ pin: '4321' })
        .expect(204, '');

      const data = updateSpy.mock.calls[0]?.[0].data as {
        pinHash: string;
        pinFailedCount: number;
        pinLockedUntil: null;
      };
      expect(data.pinFailedCount).toBe(0);
      expect(data.pinLockedUntil).toBeNull();
      await expect(verifySecret(data.pinHash, '4321')).resolves.toBe(true);
    });
  });
});
