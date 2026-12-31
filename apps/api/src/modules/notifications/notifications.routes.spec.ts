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

describe('Parent notifications and alerts (FR-NOT-01..04, FR-REQ-01)', () => {
  describe('restrict notification endpoints to PARENT only', () => {
    it('rejects unauthenticated callers with 401 and ADMIN/CASHIER with 403 (US-AUTH-01-AC4)', async () => {
      await request(app).get('/api/v1/notifications').expect(401);
      await request(app).get('/api/v1/notifications').set(adminAuth).expect(403);
      await request(app).get('/api/v1/notifications').set(cashierAuth).expect(403);
      await request(app).post('/api/v1/notifications/read-all').set(adminAuth).expect(403);
    });
  });

  describe('list recent notifications newest-first with total unreadCount (FR-NOT-01)', () => {
    it('GET /api/v1/notifications returns formatted notifications and unreadCount (US-PAR-09-AC2)', async () => {
      const createdAt = new Date('2026-03-01T02:00:00.000Z');
      const findMany = jest.spyOn(prisma.notification, 'findMany').mockResolvedValue([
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
      expect(findMany).toHaveBeenCalledWith({
        where: { userId: parentId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
      });
    });
  });

  describe('mark single or all notifications read with ownership and idempotency', () => {
    it('PATCH /notifications/:id/read validates UUID, 404s unowned/missing, updates unread once, and is idempotent (US-PAR-09-AC3, US-PAR-09-AC4)', async () => {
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

    it('POST /api/v1/notifications/read-all marks all unread notifications for the signed-in parent (US-PAR-09-AC3)', async () => {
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

  describe('edge-triggered low-balance alert and re-arm on recovery (FR-NOT-02)', () => {
    it('alerts once in-app + email honoring emailPrefs, stays quiet on repeated low balance/null threshold/lost race, and re-arms at >= threshold (US-PAR-07-AC2, US-PAR-07-AC3, US-PAR-07-AC4, US-PAR-09-AC1, US-PAR-10-AC1)', async () => {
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
      const updateManySpy = jest
        .spyOn(prisma.student, 'updateMany')
        .mockResolvedValueOnce({ count: 1 });
      const inAppSpy = jest
        .spyOn(prisma.notification, 'createMany')
        .mockResolvedValue({ count: 2 });
      const mailSpy = jest.spyOn(mailService, 'send').mockResolvedValue();

      await notificationsService.checkLowBalance(studentId, 15, 25);

      expect(inAppSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy).toHaveBeenCalledTimes(1);
      const [to, , html] = mailSpy.mock.calls[0]!;
      expect(to).toBe('p1@schoolcoin.local');
      expect(html).toContain('Khang &#60;7A1&#62;');
      expect(html).toContain('15 xu');
      expect(html).not.toContain('<7A1>');

      // Repeated purchase while already alerted -> no update, no alert.
      updateManySpy.mockClear();
      inAppSpy.mockClear();
      mailSpy.mockClear();
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Khang',
        lowBalanceThreshold: 20,
        lowBalanceAlerted: true,
        parents: [{ parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } }],
      } as never);
      await notificationsService.checkLowBalance(studentId, 10, 15);
      expect(updateManySpy).not.toHaveBeenCalled();
      expect(inAppSpy).not.toHaveBeenCalled();

      // Threshold disabled (null) -> no-op.
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Khang',
        lowBalanceThreshold: null,
        lowBalanceAlerted: false,
        parents: [{ parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } }],
      } as never);
      await notificationsService.checkLowBalance(studentId, 0, 20);
      expect(updateManySpy).not.toHaveBeenCalled();

      // Concurrent race condition (updateMany count === 0) -> no duplicate alert.
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Khang',
        lowBalanceThreshold: 20,
        lowBalanceAlerted: false,
        parents: [{ parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } }],
      } as never);
      updateManySpy.mockResolvedValueOnce({ count: 0 });
      await notificationsService.checkLowBalance(studentId, 5, 25);
      expect(inAppSpy).not.toHaveBeenCalled();
      expect(mailSpy).not.toHaveBeenCalled();

      // Recovery at exact boundary (balance === threshold) re-arms without sending an alert.
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Khang',
        lowBalanceThreshold: 20,
        lowBalanceAlerted: true,
        parents: [{ parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } }],
      } as never);
      updateManySpy.mockResolvedValueOnce({ count: 1 });

      await notificationsService.checkLowBalance(studentId, 20, 25);
      expect(updateManySpy).toHaveBeenLastCalledWith({
        where: { id: studentId, lowBalanceThreshold: 20, lowBalanceAlerted: true },
        data: { lowBalanceAlerted: false },
      });
      expect(inAppSpy).not.toHaveBeenCalled();
      expect(mailSpy).not.toHaveBeenCalled();
    });
  });

  describe('deliver NEW_REQUEST, TOPUP_PAID, and CARD_LOCKED honoring emailPrefs & best-effort SMTP', () => {
    it('writes in-app notices for newRequest and delivers emailNewRequest with note fallback, opt-out, and SMTP resilience (US-PAR-09-AC1, US-PAR-09-AC5, US-PAR-10-AC1)', async () => {
      const txCreateMany = jest.fn().mockResolvedValue({ count: 2 });
      const fakeTx = { notification: { createMany: txCreateMany } } as never;

      await notificationsService.newRequest(fakeTx, [parentId, otherParentId], {
        id: 'req-1',
        studentId,
        amountCredits: 50,
        student: { fullName: 'Nguyễn Minh Khang' },
      } as never);
      expect(txCreateMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            userId: parentId,
            type: NotificationType.NEW_REQUEST,
            data: { requestId: 'req-1', studentId },
          }),
          expect.objectContaining({
            userId: otherParentId,
            type: NotificationType.NEW_REQUEST,
          }),
        ],
      });

      const mailSpy = jest
        .spyOn(mailService, 'send')
        .mockRejectedValueOnce(new Error('SMTP timeout')) // the next parent still gets theirs
        .mockResolvedValueOnce();
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      jest
        .spyOn(prisma.parentStudent, 'findMany')
        .mockResolvedValueOnce([
          { parent: { email: 'p1@schoolcoin.local', emailPrefs: { NEW_REQUEST: true } } },
          { parent: { email: 'p2@schoolcoin.local', emailPrefs: { NEW_REQUEST: false } } },
          { parent: { email: null, emailPrefs: null } },
          { parent: { email: 'p3@schoolcoin.local', emailPrefs: null } },
        ] as never);

      await notificationsService.emailNewRequest({
        id: 'req-1',
        studentId,
        studentName: 'Nguyễn Minh Khang',
        amountCredits: 50,
        note: null,
        status: 'PENDING',
        decidedById: null,
        decidedByName: null,
        decidedAt: null,
        declineReason: null,
        expiresAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        topUpId: null,
      });

      expect(mailSpy).toHaveBeenCalledTimes(2);
      expect(mailSpy.mock.calls[0]![0]).toBe('p1@schoolcoin.local');
      expect(mailSpy.mock.calls[0]![2]).toContain('Không có lời nhắn kèm theo.');
      expect(errorSpy).toHaveBeenCalledWith('[notifications] Could not send NEW_REQUEST email');
    });

    it('delivers topUpPaid and cardLocked in-app notices while honoring emailPrefs opt-outs (US-PAR-03-AC6, US-PAR-09-AC1, US-PAR-10-AC1)', async () => {
      const mailSpy = jest.spyOn(mailService, 'send').mockResolvedValue();
      const inAppSpy = jest
        .spyOn(prisma.notification, 'createMany')
        .mockResolvedValue({ count: 2 });

      // topUpPaid with balanceAfter re-arms the low-balance alert and honors TOPUP_PAID opt-out.
      const rearmSpy = jest.spyOn(prisma.student, 'updateMany').mockResolvedValue({ count: 1 });
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Nguyễn Minh Khang',
        parents: [
          { parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } },
          {
            parentId: otherParentId,
            parent: { email: 'p2@schoolcoin.local', emailPrefs: { TOPUP_PAID: false } },
          },
        ],
      } as never);
      await notificationsService.topUpPaid({
        studentId,
        amountCredits: 100,
        balanceAfter: 120,
        topUpId: 'topup-1',
      });
      expect(rearmSpy).toHaveBeenCalledWith({
        where: { id: studentId, lowBalanceThreshold: { lte: 120 } },
        data: { lowBalanceAlerted: false },
      });
      expect(inAppSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy.mock.calls[0]![0]).toBe('p1@schoolcoin.local');
      expect(mailSpy.mock.calls[0]![2]).toContain('100 xu');

      // cardLocked with omitted reasonText uses default copy and honors CARD_LOCKED opt-out.
      mailSpy.mockClear();
      inAppSpy.mockClear();
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        fullName: 'Nguyễn Minh Khang',
        parents: [
          { parentId, parent: { email: 'p1@schoolcoin.local', emailPrefs: null } },
          {
            parentId: otherParentId,
            parent: { email: 'p2@schoolcoin.local', emailPrefs: { CARD_LOCKED: false } },
          },
        ],
      } as never);
      await notificationsService.cardLocked({
        studentId,
        cardId: 'card-1',
      });
      expect(inAppSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy.mock.calls[0]![0]).toBe('p1@schoolcoin.local');
      expect(mailSpy.mock.calls[0]![2]).toContain('Thẻ học sinh đã được khóa để đảm bảo an toàn.');
    });
  });
});
