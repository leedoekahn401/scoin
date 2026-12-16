import { Role, RULES } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { settingsRouter } from './settings.routes';

const app = express().use(express.json()).use('/api/v1', settingsRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const adminId = '11111111-1111-4111-8111-111111111111';
const adminAuth = as(adminId, Role.ADMIN);
const accountantAuth = as('22222222-2222-4222-8222-222222222222', Role.ACCOUNTANT);
const parentAuth = as('33333333-3333-4333-8333-333333333333', Role.PARENT);

const seededRows = [
  { key: 'pinThresholdCredits', value: 60 },
  { key: 'topupMinCredits', value: 20 },
  { key: 'topupMaxCredits', value: 1500 },
  { key: 'topupExpiryMinutes', value: 45 },
  {
    key: 'schoolBank',
    value: { name: 'Vietcombank', account: '1234567890', holder: 'TRUONG THCS ABC' },
  },
];

afterEach(() => jest.restoreAllMocks());

describe('Settings routes (FR-ADM-05)', () => {
  describe('GET /api/v1/settings/public', () => {
    it('returns stored payment thresholds without authentication', async () => {
      jest.spyOn(prisma.setting, 'findMany').mockResolvedValue(seededRows as never);

      const res = await request(app).get('/api/v1/settings/public').expect(200);
      expect(res.body).toEqual({
        pinThresholdCredits: 60,
        topUpMinCredits: 20,
        topUpMaxCredits: 1500,
        topUpExpiryMinutes: 45,
      });
      expect(res.body.bank).toBeUndefined();
    });

    it('falls back to RULES defaults when rows are absent', async () => {
      jest.spyOn(prisma.setting, 'findMany').mockResolvedValue([] as never);

      const res = await request(app).get('/api/v1/settings/public').expect(200);
      expect(res.body).toEqual({
        pinThresholdCredits: RULES.PIN_THRESHOLD_CREDITS,
        topUpMinCredits: RULES.TOPUP_MIN_CREDITS,
        topUpMaxCredits: RULES.TOPUP_MAX_CREDITS,
        topUpExpiryMinutes: RULES.TOPUP_EXPIRY_MINUTES,
      });
    });
  });

  describe('authorization', () => {
    it('restricts /admin/settings to ADMIN only', async () => {
      await request(app).get('/api/v1/admin/settings').expect(401);
      await request(app).get('/api/v1/admin/settings').set(parentAuth).expect(403);
      await request(app).get('/api/v1/admin/settings').set(accountantAuth).expect(403);
      await request(app).put('/api/v1/admin/settings').set(accountantAuth).send({}).expect(403);
    });
  });

  describe('GET /api/v1/admin/settings', () => {
    it('returns stored settings mapped to the Settings wire shape', async () => {
      jest.spyOn(prisma.setting, 'findMany').mockResolvedValue(seededRows as never);

      const res = await request(app).get('/api/v1/admin/settings').set(adminAuth).expect(200);
      expect(res.body).toEqual({
        pinThresholdCredits: 60,
        topUpMinCredits: 20,
        topUpMaxCredits: 1500,
        topUpExpiryMinutes: 45,
        bank: {
          bankName: 'Vietcombank',
          accountNumber: '1234567890',
          accountHolder: 'TRUONG THCS ABC',
        },
      });
    });

    it('falls back to RULES and config.schoolBank when database is empty', async () => {
      jest.spyOn(prisma.setting, 'findMany').mockResolvedValue([] as never);

      const res = await request(app).get('/api/v1/admin/settings').set(adminAuth).expect(200);
      expect(res.body).toEqual({
        pinThresholdCredits: RULES.PIN_THRESHOLD_CREDITS,
        topUpMinCredits: RULES.TOPUP_MIN_CREDITS,
        topUpMaxCredits: RULES.TOPUP_MAX_CREDITS,
        topUpExpiryMinutes: RULES.TOPUP_EXPIRY_MINUTES,
        bank: {
          bankName: config.schoolBank.name,
          accountNumber: config.schoolBank.account,
          accountHolder: config.schoolBank.holder,
        },
      });
    });
  });

  describe('PUT /api/v1/admin/settings', () => {
    const validPayload = {
      pinThresholdCredits: 80,
      topUpMinCredits: 50,
      topUpMaxCredits: 2500,
      topUpExpiryMinutes: 60,
      bank: {
        bankName: '  Techcombank  ',
        accountNumber: ' 999888777 ',
        accountHolder: '  TRUONG THCS XYZ  ',
      },
    };

    it('validates body bounds and rejects topUpMinCredits > topUpMaxCredits (US-ADM-06-AC4)', async () => {
      await request(app)
        .put('/api/v1/admin/settings')
        .set(adminAuth)
        .send({ ...validPayload, topUpExpiryMinutes: 2 })
        .expect(400);

      const res = await request(app)
        .put('/api/v1/admin/settings')
        .set(adminAuth)
        .send({ ...validPayload, topUpMinCredits: 500, topUpMaxCredits: 100 })
        .expect(400);

      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.details).toEqual({ field: 'topUpMinCredits', min: 500, max: 100 });
    });

    it('upserts all five setting keys and writes before/after audit log atomically (US-ADM-06-AC5)', async () => {
      jest.spyOn(prisma, '$transaction').mockImplementation(async (work) => work(prisma));
      jest.spyOn(prisma.setting, 'findMany').mockResolvedValue(seededRows as never);
      const upsertSpy = jest.spyOn(prisma.setting, 'upsert').mockResolvedValue({} as never);
      const auditSpy = jest.spyOn(prisma.auditLog, 'create').mockResolvedValue({} as never);

      const res = await request(app)
        .put('/api/v1/admin/settings')
        .set(adminAuth)
        .send(validPayload)
        .expect(200);

      const expectedNext = {
        pinThresholdCredits: 80,
        topUpMinCredits: 50,
        topUpMaxCredits: 2500,
        topUpExpiryMinutes: 60,
        bank: {
          bankName: 'Techcombank',
          accountNumber: '999888777',
          accountHolder: 'TRUONG THCS XYZ',
        },
      };

      expect(res.body).toEqual(expectedNext);
      expect(upsertSpy).toHaveBeenCalledTimes(5);
      expect(upsertSpy).toHaveBeenCalledWith({
        where: { key: 'schoolBank' },
        update: { value: { name: 'Techcombank', account: '999888777', holder: 'TRUONG THCS XYZ' } },
        create: {
          key: 'schoolBank',
          value: { name: 'Techcombank', account: '999888777', holder: 'TRUONG THCS XYZ' },
        },
      });
      expect(auditSpy).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'SETTINGS_UPDATED',
          entity: 'Setting',
          entityId: 'all',
          actorId: adminId,
          before: {
            pinThresholdCredits: 60,
            topUpMinCredits: 20,
            topUpMaxCredits: 1500,
            topUpExpiryMinutes: 45,
            bank: {
              bankName: 'Vietcombank',
              accountNumber: '1234567890',
              accountHolder: 'TRUONG THCS ABC',
            },
          },
          after: expectedNext,
        }),
      });
    });
  });
});
