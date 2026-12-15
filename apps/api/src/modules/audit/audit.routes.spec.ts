import { Role } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { auditRouter } from './audit.routes';

const app = express().use(express.json()).use('/api/v1', auditRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const adminId = '11111111-1111-4111-8111-111111111111';
const adminAuth = as(adminId, Role.ADMIN);
const accountantAuth = as('22222222-2222-4222-8222-222222222222', Role.ACCOUNTANT);
const managerAuth = as('33333333-3333-4333-8333-333333333333', Role.CAFE_MANAGER);
const parentAuth = as('44444444-4444-4444-8444-444444444444', Role.PARENT);

afterEach(() => jest.restoreAllMocks());

describe('Admin audit log routes (FR-AUD-01, FR-AUD-02, BR-03)', () => {
  describe('restrict audit log search to ADMIN only', () => {
    it('rejects unauthenticated callers (401) and non-ADMIN roles (403) (US-ADM-08-AC4, US-AUTH-01-AC4)', async () => {
      await request(app).get('/api/v1/admin/audit-logs').expect(401);
      await request(app).get('/api/v1/admin/audit-logs').set(parentAuth).expect(403);
      await request(app).get('/api/v1/admin/audit-logs').set(accountantAuth).expect(403);
      await request(app).get('/api/v1/admin/audit-logs').set(managerAuth).expect(403);
    });
  });

  describe('validate actorId, pageSize, calendar dates, and from <= to ordering', () => {
    it('rejects invalid actorId, pageSize > 100, non-existent calendar date, and reversed range with 400', async () => {
      await request(app)
        .get('/api/v1/admin/audit-logs?actorId=not-a-uuid')
        .set(adminAuth)
        .expect(400);

      await request(app).get('/api/v1/admin/audit-logs?pageSize=200').set(adminAuth).expect(400);

      await request(app).get('/api/v1/admin/audit-logs?from=2026-02-30').set(adminAuth).expect(400);

      const badRange = await request(app)
        .get('/api/v1/admin/audit-logs?from=2026-03-10&to=2026-03-05')
        .set(adminAuth)
        .expect(400);
      expect(badRange.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('return newest-first paginated entries with safe JSON and BigInt serialization', () => {
    it('serializes BigInt id to string, handles system actorId=null, and normalizes primitive/array JSON to null (US-ADM-08-AC3)', async () => {
      const findManySpy = jest.spyOn(prisma.auditLog, 'findMany').mockResolvedValue([
        {
          id: 42n,
          actorId: adminId,
          actor: { fullName: 'Nguyễn Thị Hội Đồng' },
          action: 'SETTINGS_UPDATED',
          entity: 'Setting',
          entityId: 'all',
          before: { pinThresholdCredits: 50 },
          after: { pinThresholdCredits: 80 },
          ip: '127.0.0.1',
          createdAt: new Date('2026-03-02T03:00:00.000Z'),
        },
        {
          id: 41n,
          actorId: null,
          actor: null,
          action: 'CONSISTENCY_CHECK',
          entity: 'Wallet',
          entityId: 'all',
          before: ['unexpected-array'],
          after: 'primitive-ignored',
          ip: null,
          createdAt: new Date('2026-03-01T19:00:00.000Z'),
        },
      ] as never);
      jest.spyOn(prisma.auditLog, 'count').mockResolvedValue(2 as never);

      const res = await request(app).get('/api/v1/admin/audit-logs').set(adminAuth).expect(200);

      expect(findManySpy).toHaveBeenCalledWith({
        where: {},
        include: { actor: { select: { fullName: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 20,
      });
      expect(res.body).toEqual({
        page: 1,
        pageSize: 20,
        total: 2,
        items: [
          {
            id: '42',
            actorId: adminId,
            actorName: 'Nguyễn Thị Hội Đồng',
            action: 'SETTINGS_UPDATED',
            entity: 'Setting',
            entityId: 'all',
            before: { pinThresholdCredits: 50 },
            after: { pinThresholdCredits: 80 },
            ip: '127.0.0.1',
            createdAt: '2026-03-02T03:00:00.000Z',
          },
          {
            id: '41',
            actorId: null,
            actorName: null,
            action: 'CONSISTENCY_CHECK',
            entity: 'Wallet',
            entityId: 'all',
            before: null,
            after: null,
            ip: null,
            createdAt: '2026-03-01T19:00:00.000Z',
          },
        ],
      });
    });
  });

  describe('filter by actorId, entity, single action prefix, and Vietnam date boundaries (BR-03)', () => {
    it('applies combined filters and supports single-bound from-only / to-only date ranges (US-ADM-08-AC3)', async () => {
      const findManySpy = jest.spyOn(prisma.auditLog, 'findMany').mockResolvedValue([] as never);
      const countSpy = jest.spyOn(prisma.auditLog, 'count').mockResolvedValue(0 as never);

      await request(app)
        .get(
          `/api/v1/admin/audit-logs?page=2&pageSize=25&actorId=${adminId}&entity=Student&action=STUDENT_&from=2026-03-01&to=2026-03-02`,
        )
        .set(adminAuth)
        .expect(200);

      const expectedWhere = {
        actorId: adminId,
        entity: { equals: 'Student', mode: 'insensitive' },
        action: { startsWith: 'STUDENT_', mode: 'insensitive' },
        createdAt: {
          gte: new Date('2026-03-01T00:00:00+07:00'),
          lt: new Date('2026-03-03T00:00:00+07:00'),
        },
      };

      expect(findManySpy).toHaveBeenCalledWith({
        where: expectedWhere,
        include: { actor: { select: { fullName: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 25,
        take: 25,
      });
      expect(countSpy).toHaveBeenCalledWith({ where: expectedWhere });

      // Single-bound `from` only -> gte without lt
      await request(app).get('/api/v1/admin/audit-logs?from=2026-03-05').set(adminAuth).expect(200);
      expect(findManySpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { createdAt: { gte: new Date('2026-03-05T00:00:00+07:00') } },
        }),
      );

      // Single-bound `to` only -> lt next VN midnight without gte
      await request(app).get('/api/v1/admin/audit-logs?to=2026-03-05').set(adminAuth).expect(200);
      expect(findManySpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { createdAt: { lt: new Date('2026-03-06T00:00:00+07:00') } },
        }),
      );
    });
  });

  describe('filter by comma-separated action prefixes for grouped audit tabs', () => {
    it('trims whitespace, ignores empty entries, and builds case-insensitive OR startsWith filter (US-ADM-08-AC3)', async () => {
      const findManySpy = jest.spyOn(prisma.auditLog, 'findMany').mockResolvedValue([] as never);
      jest.spyOn(prisma.auditLog, 'count').mockResolvedValue(0 as never);

      await request(app)
        .get('/api/v1/admin/audit-logs?action=STUDENT_,%20,%20PARENT_,student.')
        .set(adminAuth)
        .expect(200);

      expect(findManySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { action: { startsWith: 'STUDENT_', mode: 'insensitive' } },
              { action: { startsWith: 'PARENT_', mode: 'insensitive' } },
              { action: { startsWith: 'student.', mode: 'insensitive' } },
            ],
          },
        }),
      );
    });
  });
});
