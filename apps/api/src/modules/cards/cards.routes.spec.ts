import { CardStatus } from '@prisma/client';
import { Role } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { mailService } from '../notifications/mail.service';
import { cardsRouter } from './cards.routes';

const app = express().use(express.json()).use('/api/v1', cardsRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const adminId = '11111111-1111-4111-8111-111111111111';
const adminAuth = as(adminId, Role.ADMIN);
const managerAuth = as('22222222-2222-4222-8222-222222222222', Role.CAFE_MANAGER);
const parentAuth = as('33333333-3333-4333-8333-333333333333', Role.PARENT);

const studentId1 = 'aaaa1111-1111-4111-8111-111111111111';
const studentId2 = 'bbbb2222-2222-4222-8222-222222222222';
const cardId = 'cccc3333-3333-4333-8333-333333333333';

beforeEach(() => {
  jest.spyOn(prisma.auditLog, 'create').mockResolvedValue({} as never);
});

afterEach(() => jest.restoreAllMocks());

describe('Admin cards routes (FR-ADM-02)', () => {
  describe('authorization', () => {
    it('rejects unauthenticated callers with 401 and non-ADMIN roles with 403 (US-PAR-08-AC3)', async () => {
      await request(app).post(`/api/v1/admin/students/${studentId1}/cards`).expect(401);
      await request(app)
        .post(`/api/v1/admin/students/${studentId1}/cards`)
        .set(managerAuth)
        .expect(403);
      await request(app)
        .post(`/api/v1/admin/students/${studentId1}/cards`)
        .set(parentAuth)
        .expect(403);
    });
  });

  describe('POST /api/v1/admin/students/:id/cards', () => {
    it('replaces existing non-REPLACED cards and issues a new ACTIVE card (BR-12) (US-ADM-02-AC1, US-ADM-02-AC2)', async () => {
      await request(app).post('/api/v1/admin/students/bad-id/cards').set(adminAuth).expect(400);

      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce(null);
      await request(app)
        .post(`/api/v1/admin/students/${studentId1}/cards`)
        .set(adminAuth)
        .expect(404);

      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({ id: studentId1 } as never);
      jest.spyOn(prisma, '$transaction').mockImplementation(async (work) => work(prisma));
      const replaceSpy = jest.spyOn(prisma.card, 'updateMany').mockResolvedValue({ count: 1 });
      const issuedAt = new Date('2026-02-01T00:00:00.000Z');
      const createSpy = jest.spyOn(prisma.card, 'create').mockImplementation(((args: {
        data: { studentId: string; code: string; status: CardStatus; issuedById: string };
      }) =>
        Promise.resolve({
          id: cardId,
          studentId: args.data.studentId,
          code: args.data.code,
          status: args.data.status,
          issuedAt,
          issuedById: args.data.issuedById,
          createdAt: issuedAt,
          updatedAt: issuedAt,
        })) as never);

      const res = await request(app)
        .post(`/api/v1/admin/students/${studentId1}/cards`)
        .set(adminAuth)
        .expect(201);

      expect(replaceSpy).toHaveBeenCalledWith({
        where: { studentId: studentId1, status: { not: CardStatus.REPLACED } },
        data: { status: CardStatus.REPLACED },
      });
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(res.body).toMatchObject({
        id: cardId,
        studentId: studentId1,
        status: CardStatus.ACTIVE,
        issuedById: adminId,
        issuedAt: issuedAt.toISOString(),
      });
      expect(res.body.code).toMatch(/^[A-Z2-7]{16}$/);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'CARD_ISSUED',
            entity: 'Card',
            entityId: cardId,
          }),
        }),
      );
    });
  });

  describe('POST /api/v1/admin/cards/:id/lock', () => {
    it('locks an ACTIVE card and notifies linked parents in-app and by email, but is idempotent if already LOCKED (US-ADM-02-AC4)', async () => {
      jest.spyOn(prisma.card, 'findUnique').mockResolvedValueOnce(null);
      await request(app).post(`/api/v1/admin/cards/${cardId}/lock`).set(adminAuth).expect(404);

      const issuedAt = new Date('2026-02-01T00:00:00.000Z');
      jest.spyOn(prisma.card, 'findUnique').mockResolvedValueOnce({
        id: cardId,
        studentId: studentId1,
        code: 'DEMOKHANG7A1CARD',
        status: CardStatus.ACTIVE,
        issuedAt,
        issuedById: adminId,
      } as never);
      jest.spyOn(prisma.card, 'update').mockResolvedValue({
        id: cardId,
        studentId: studentId1,
        code: 'DEMOKHANG7A1CARD',
        status: CardStatus.LOCKED,
        issuedAt,
        issuedById: adminId,
      } as never);
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Nguyễn Minh Khang',
        parents: [
          {
            parentId: 'parent-1',
            parent: { email: 'p1@schoolcoin.local', emailPrefs: { CARD_LOCKED: true } },
          },
          {
            parentId: 'parent-2',
            parent: { email: 'p2@schoolcoin.local', emailPrefs: { CARD_LOCKED: false } },
          },
        ],
      } as never);
      const notifySpy = jest
        .spyOn(prisma.notification, 'createMany')
        .mockResolvedValue({ count: 2 });
      const mailSpy = jest.spyOn(mailService, 'send').mockResolvedValue();

      const locked = await request(app)
        .post(`/api/v1/admin/cards/${cardId}/lock`)
        .set(adminAuth)
        .expect(200);
      expect(locked.body.status).toBe(CardStatus.LOCKED);
      expect(notifySpy).toHaveBeenCalledTimes(1);
      expect(mailSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy).toHaveBeenCalledWith(
        'p1@schoolcoin.local',
        'Thẻ của Nguyễn Minh Khang đã bị khóa',
        expect.stringContaining('Nhà trường đã khóa thẻ'),
      );

      // Already LOCKED: returns card without writing duplicate notifications or emails.
      notifySpy.mockClear();
      mailSpy.mockClear();
      jest.spyOn(prisma.card, 'findUnique').mockResolvedValueOnce({
        id: cardId,
        studentId: studentId1,
        code: 'DEMOKHANG7A1CARD',
        status: CardStatus.LOCKED,
        issuedAt,
        issuedById: adminId,
      } as never);

      const again = await request(app)
        .post(`/api/v1/admin/cards/${cardId}/lock`)
        .set(adminAuth)
        .expect(200);
      expect(again.body.status).toBe(CardStatus.LOCKED);
      expect(notifySpy).not.toHaveBeenCalled();
      expect(mailSpy).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/admin/cards/print', () => {
    it('validates studentIds and returns printable cards in requested order for active cards only (US-ADM-02-AC5)', async () => {
      await request(app).get('/api/v1/admin/cards/print').set(adminAuth).expect(400);
      await request(app)
        .get('/api/v1/admin/cards/print?studentIds=not-a-uuid')
        .set(adminAuth)
        .expect(400);

      jest.spyOn(prisma.student, 'findMany').mockResolvedValue([
        {
          id: studentId2,
          fullName: 'Nguyễn Bảo Ngọc',
          className: '8A2',
          studentCode: 'HS0002',
          photoUrl: null,
          cards: [],
        },
        {
          id: studentId1,
          fullName: 'Nguyễn Minh Khang',
          className: '7A1',
          studentCode: 'HS0001',
          photoUrl: '/uploads/khang.jpg',
          cards: [{ code: 'DEMOKHANG7A1CARD' }],
        },
      ] as never);

      const res = await request(app)
        .get(`/api/v1/admin/cards/print?studentIds=${studentId1},${studentId2}`)
        .set(adminAuth)
        .expect(200);

      expect(res.body).toEqual([
        {
          studentId: studentId1,
          fullName: 'Nguyễn Minh Khang',
          className: '7A1',
          studentCode: 'HS0001',
          photoUrl: '/uploads/khang.jpg',
          cardCode: 'DEMOKHANG7A1CARD',
        },
      ]);
    });
  });
});
