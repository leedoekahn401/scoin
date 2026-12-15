import { Role, RULES } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { settingsRouter } from './settings.routes';
import { settingsService } from './settings.service';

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

describe('UC-21: System settings routes & service (FR-ADM-05, FR-AUD-01, BR-05)', () => {
  describe('UC-21 / AC-1: serve public thresholds without auth or bank details', () => {
    it('returns stored payment thresholds without authentication and omits bank', async () => {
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

    it('falls back to RULES defaults when setting rows are absent', async () => {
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

  describe('UC-21 / AC-2: restrict /admin/settings to ADMIN only', () => {
    it('rejects unauthenticated callers (401) and non-ADMIN roles (403)', async () => {
      await request(app).get('/api/v1/admin/settings').expect(401);
      await request(app).get('/api/v1/admin/settings').set(parentAuth).expect(403);
      await request(app).get('/api/v1/admin/settings').set(accountantAuth).expect(403);
      await request(app).put('/api/v1/admin/settings').set(accountantAuth).send({}).expect(403);
    });
  });

  describe('UC-21 / AC-3: return full settings with seed/wire bank normalization and fallbacks', () => {
    it('maps seed-format bank keys (name/account/holder) and wire-format keys (bankName/accountNumber/accountHolder)', async () => {
      jest.spyOn(prisma.setting, 'findMany').mockResolvedValueOnce(seededRows as never);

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

      jest.spyOn(prisma.setting, 'findMany').mockResolvedValueOnce([
        {
          key: 'schoolBank',
          value: { bankName: '  BIDV  ', accountNumber: '', accountHolder: 'TRUONG A' },
        },
      ] as never);

      const wire = await request(app).get('/api/v1/admin/settings').set(adminAuth).expect(200);
      expect(wire.body.bank).toEqual({
        bankName: 'BIDV',
        accountNumber: config.schoolBank.account,
        accountHolder: 'TRUONG A',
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

  describe('UC-21 / AC-4: validate settings bounds and enforce topUpMinCredits <= topUpMaxCredits', () => {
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

    it('rejects out-of-range fields and topUpMinCredits > topUpMaxCredits (400), while accepting equal bounds', async () => {
      await request(app)
        .put('/api/v1/admin/settings')
        .set(adminAuth)
        .send({ ...validPayload, topUpExpiryMinutes: 2 })
        .expect(400);

      await request(app)
        .put('/api/v1/admin/settings')
        .set(adminAuth)
        .send({ ...validPayload, pinThresholdCredits: -1 })
        .expect(400);

      await request(app)
        .put('/api/v1/admin/settings')
        .set(adminAuth)
        .send({ ...validPayload, bank: { ...validPayload.bank, bankName: '   ' } })
        .expect(400);

      const res = await request(app)
        .put('/api/v1/admin/settings')
        .set(adminAuth)
        .send({ ...validPayload, topUpMinCredits: 500, topUpMaxCredits: 100 })
        .expect(400);

      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.details).toEqual({ field: 'topUpMinCredits', min: 500, max: 100 });

      // Boundary equality: topUpMinCredits === topUpMaxCredits is allowed.
      jest.spyOn(prisma, '$transaction').mockImplementation(async (work) => work(prisma));
      jest.spyOn(prisma.setting, 'findMany').mockResolvedValue(seededRows as never);
      jest.spyOn(prisma.setting, 'upsert').mockResolvedValue({} as never);
      jest.spyOn(prisma.auditLog, 'create').mockResolvedValue({} as never);

      const equalRes = await request(app)
        .put('/api/v1/admin/settings')
        .set(adminAuth)
        .send({ ...validPayload, topUpMinCredits: 100, topUpMaxCredits: 100 })
        .expect(200);
      expect(equalRes.body.topUpMinCredits).toBe(100);
      expect(equalRes.body.topUpMaxCredits).toBe(100);
    });
  });

  describe('UC-21 / AC-5: persist all 5 keys and record before/after audit atomically (FR-AUD-01)', () => {
    it('upserts all five setting keys with trimmed bank fields and writes before/after audit log', async () => {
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

  describe('UC-21 / AC-6: expose pinThreshold() helper for POS (BR-05)', () => {
    it('returns stored numeric pinThresholdCredits or falls back to RULES default', async () => {
      jest
        .spyOn(prisma.setting, 'findUnique')
        .mockResolvedValueOnce({ key: 'pinThresholdCredits', value: 75 } as never)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ key: 'pinThresholdCredits', value: 'bad' } as never);

      await expect(settingsService.pinThreshold()).resolves.toBe(75);
      await expect(settingsService.pinThreshold()).resolves.toBe(RULES.PIN_THRESHOLD_CREDITS);
      await expect(settingsService.pinThreshold()).resolves.toBe(RULES.PIN_THRESHOLD_CREDITS);
    });
  });
});
