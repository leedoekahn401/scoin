import { NotificationType, Role } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { mailService } from './mail.service';
import { notificationsRouter } from './notifications.routes';
import { notificationsService } from './notifications.service';

const app = express().use(express.json()).use('/api/v1', notificationsRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const parentId = '11111111-1111-4111-8111-111111111111';
const otherParentId = '22222222-2222-4222-8222-222222222222';
const parentAuth = as(parentId, Role.PARENT);
const adminAuth = as('33333333-3333-4333-8333-333333333333', Role.ADMIN);
const cashierAuth = as('44444444-4444-4444-8444-444444444444', Role.CASHIER);

const notifId = 'aaaa1111-1111-4111-8111-111111111111';
const studentId = 'bbbb2222-2222-4222-8222-222222222222';

afterEach(() => jest.restoreAllMocks());

describe('Notifications routes and alerts (FR-NOT-01..04)', () => {
  describe('HTTP routes (FR-NOT-01)', () => {
    it('rejects unauthenticated callers with 401 and non-PARENT roles with 403', async () => {
      await request(app).get('/api/v1/notifications').expect(401);
      await request(app).get('/api/v1/notifications').set(adminAuth).expect(403);
      await request(app).get('/api/v1/notifications').set(cashierAuth).expect(403);
    });

    it('GET /api/v1/notifications lists notifications with unreadCount (US-PAR-09-AC2)', async () => {
      const createdAt = new Date('2026-03-01T02:00:00.000Z');
      jest.spyOn(prisma.notification, 'findMany').mockResolvedValue([
        {
          id: notifId,
          userId: parentId,
          type: NotificationType.LOW_BALANCE,
          title: 'Số dư sắp hết',
          body: 'Khang còn 15 xu.',
          data: { studentId, balance: 15, threshold: 20 },
          readAt: null,
          createdAt,
          updatedAt: createdAt,
        },
      ] as never);
      jest.spyOn(prisma.notification, 'count').mockResolvedValue(3);

      const res = await request(app).get('/api/v1/notifications').set(parentAuth).expect(200);

      expect(res.body).toEqual({
        items: [
          {
            id: notifId,
            userId: parentId,
            type: NotificationType.LOW_BALANCE,
            title: 'Số dư sắp hết',
            body: 'Khang còn 15 xu.',
            data: { studentId, balance: 15, threshold: 20 },
            readAt: null,
            createdAt: createdAt.toISOString(),
          },
        ],
        unreadCount: 3,
      });
    });

    it('PATCH /api/v1/notifications/:id/read marks own notification read and 404s others (US-PAR-09-AC3, US-PAR-09-AC4)', async () => {
      await request(app).patch('/api/v1/notifications/bad-id/read').set(parentAuth).expect(400);

      jest.spyOn(prisma.notification, 'findUnique').mockResolvedValueOnce(null);
      await request(app).patch(`/api/v1/notifications/${notifId}/read`).set(parentAuth).expect(404);

      jest
        .spyOn(prisma.notification, 'findUnique')
        .mockResolvedValueOnce({ userId: otherParentId, readAt: null } as never);
      await request(app).patch(`/api/v1/notifications/${notifId}/read`).set(parentAuth).expect(404);

      jest
        .spyOn(prisma.notification, 'findUnique')
        .mockResolvedValueOnce({ userId: parentId, readAt: null } as never);
      const updateSpy = jest.spyOn(prisma.notification, 'update').mockResolvedValue({} as never);

      await request(app)
        .patch(`/api/v1/notifications/${notifId}/read`)
        .set(parentAuth)
        .expect(204, '');
      expect(updateSpy).toHaveBeenCalledTimes(1);

      // Already read: idempotent, no extra update.
      updateSpy.mockClear();
      jest
        .spyOn(prisma.notification, 'findUnique')
        .mockResolvedValueOnce({ userId: parentId, readAt: new Date() } as never);
      await request(app)
        .patch(`/api/v1/notifications/${notifId}/read`)
        .set(parentAuth)
        .expect(204, '');
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it('POST /api/v1/notifications/read-all marks all unread notifications read (US-PAR-09-AC3)', async () => {
      const updateManySpy = jest
        .spyOn(prisma.notification, 'updateMany')
        .mockResolvedValue({ count: 4 });

      await request(app).post('/api/v1/notifications/read-all').set(parentAuth).expect(204, '');
      expect(updateManySpy).toHaveBeenCalledWith({
        where: { userId: parentId, readAt: null },
        data: { readAt: expect.any(Date) },
      });
    });
  });

  describe('Alert delivery and email templates (FR-NOT-02..04)', () => {
    it('checkLowBalance alerts once in-app + email, respects emailPrefs, and re-arms on recovery (US-PAR-07-AC2, US-PAR-07-AC4, US-PAR-09-AC1, US-PAR-10-AC1)', async () => {
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Khang <7A1>',
        lowBalanceThreshold: 20,
        lowBalanceAlerted: false,
        parents: [
          { parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } },
          {
            parentId: otherParentId,
            parent: { email: 'p2@schoolcoin.local', emailPrefs: { LOW_BALANCE: false } },
          },
        ],
      } as never);
      jest.spyOn(prisma.student, 'updateMany').mockResolvedValueOnce({ count: 1 });
      const inAppSpy = jest
        .spyOn(prisma.notification, 'createMany')
        .mockResolvedValue({ count: 2 });
      const mailSpy = jest.spyOn(mailService, 'send').mockResolvedValue();

      await notificationsService.checkLowBalance(studentId, 15);

      expect(inAppSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy).toHaveBeenCalledTimes(1);
      const [to, , html] = mailSpy.mock.calls[0]!;
      expect(to).toBe('p1@schoolcoin.local');
      expect(html).toContain('Khang &#60;7A1&#62;');
      expect(html).toContain('15 xu');
      expect(html).not.toContain('<7A1>');

      // Recovery back to >= threshold re-arms lowBalanceAlerted without sending an alert.
      inAppSpy.mockClear();
      mailSpy.mockClear();
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Khang',
        lowBalanceThreshold: 20,
        lowBalanceAlerted: true,
        parents: [{ parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } }],
      } as never);
      const rearmSpy = jest.spyOn(prisma.student, 'updateMany').mockResolvedValueOnce({ count: 1 });

      await notificationsService.checkLowBalance(studentId, 50);
      expect(rearmSpy).toHaveBeenCalledWith({
        where: { id: studentId, lowBalanceThreshold: 20, lowBalanceAlerted: true },
        data: { lowBalanceAlerted: false },
      });
      expect(inAppSpy).not.toHaveBeenCalled();
      expect(mailSpy).not.toHaveBeenCalled();
    });

    it('renders and delivers emailNewRequest, topUpPaid, and cardLocked templates (US-PAR-09-AC1, US-PAR-03-AC6)', async () => {
      const mailSpy = jest.spyOn(mailService, 'send').mockResolvedValue();
      jest.spyOn(prisma.notification, 'createMany').mockResolvedValue({ count: 1 });

      // 1. emailNewRequest
      jest
        .spyOn(prisma.parentStudent, 'findMany')
        .mockResolvedValueOnce([
          { parent: { email: 'p1@schoolcoin.local', emailPrefs: { NEW_REQUEST: true } } },
        ] as never);
      await notificationsService.emailNewRequest({
        id: 'req-1',
        studentId,
        studentName: 'Nguyễn Minh Khang',
        amountCredits: 50,
        note: 'Con mua cơm trưa',
        status: 'PENDING',
        decidedById: null,
        decidedByName: null,
        decidedAt: null,
        declineReason: null,
        expiresAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        topUpId: null,
      });
      expect(mailSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy.mock.calls[0]![2]).toContain('Con mua cơm trưa');

      // 2. topUpPaid (also triggers checkLowBalance when balanceAfter is provided)
      mailSpy.mockClear();
      jest
        .spyOn(prisma.student, 'findUnique')
        .mockResolvedValueOnce({
          fullName: 'Nguyễn Minh Khang',
          lowBalanceThreshold: 20,
          lowBalanceAlerted: false,
          parents: [],
        } as never)
        .mockResolvedValueOnce({
          fullName: 'Nguyễn Minh Khang',
          parents: [{ parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } }],
        } as never);
      await notificationsService.topUpPaid({
        studentId,
        amountCredits: 100,
        balanceAfter: 120,
        topUpId: 'topup-1',
      });
      expect(mailSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy.mock.calls[0]![2]).toContain('100 xu');

      // 3. cardLocked
      mailSpy.mockClear();
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Nguyễn Minh Khang',
        parents: [{ parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } }],
      } as never);
      await notificationsService.cardLocked({
        studentId,
        cardId: 'card-1',
        reasonText: 'Phụ huynh báo mất thẻ.',
      });
      expect(mailSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy.mock.calls[0]![2]).toContain('Phụ huynh báo mất thẻ.');
    });
  });
});
