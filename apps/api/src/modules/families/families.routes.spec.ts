import { Prisma } from '@prisma/client';
import { Role, RULES, UserStatus } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { sha256 } from '../../common/utils/codes';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { mailService } from '../notifications/mail.service';
import { familiesRouter } from './families.routes';

const app = express().use(express.json()).use('/api/v1', familiesRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const adminAuth = as('11111111-1111-4111-8111-111111111111', Role.ADMIN);
const managerAuth = as('22222222-2222-4222-8222-222222222222', Role.CAFE_MANAGER);
const parentAuth = as('33333333-3333-4333-8333-333333333333', Role.PARENT);

const studentId1 = 'aaaa1111-1111-4111-8111-111111111111';
const studentId2 = 'bbbb2222-2222-4222-8222-222222222222';
const parentId1 = 'cccc3333-3333-4333-8333-333333333333';
const parentId2 = 'dddd4444-4444-4444-8444-444444444444';
const parentId3 = 'eeee5555-5555-4555-8555-555555555555';

const createdParentRow = {
  id: parentId1,
  role: Role.PARENT,
  email: 'parent.new@schoolcoin.local',
  username: null,
  phone: '0901234567',
  fullName: 'Nguyễn Phụ Huynh',
  status: UserStatus.ACTIVE,
  createdAt: new Date('2026-02-01T00:00:00.000Z'),
};

beforeEach(() => {
  jest.spyOn(prisma.auditLog, 'create').mockResolvedValue({} as never);
});

afterEach(() => jest.restoreAllMocks());

describe('Admin families routes (FR-FAM-01, FR-FAM-03, FR-FAM-05)', () => {
  describe('restrict family management endpoints to ADMIN only', () => {
    it('rejects unauthenticated callers with 401 and non-ADMIN roles with 403 (US-AUTH-01-AC4)', async () => {
      await request(app).post('/api/v1/admin/parents').send({}).expect(401);
      await request(app).post('/api/v1/admin/parents').set(parentAuth).send({}).expect(403);
      await request(app).post('/api/v1/admin/parents').set(managerAuth).send({}).expect(403);
      await request(app)
        .post(`/api/v1/admin/students/${studentId1}/parents`)
        .set(managerAuth)
        .send({ parentId: parentId1 })
        .expect(403);
      await request(app)
        .delete(`/api/v1/admin/students/${studentId1}/parents/${parentId1}`)
        .set(managerAuth)
        .expect(403);
    });
  });

  describe('create preset parent with 12h setup token, HTML-escaped email, and best-effort mail (FR-FAM-01)', () => {
    it('deduplicates studentIds, hashes 12h token, escapes HTML in email, audits, and succeeds if SMTP fails (US-ADM-04-AC1, US-AUTH-02-AC1)', async () => {
      jest.spyOn(prisma, '$transaction').mockImplementation(async (work) => work(prisma));
      jest.spyOn(prisma.student, 'findMany').mockResolvedValue([
        { id: studentId1, _count: { parents: 0 } },
        { id: studentId2, _count: { parents: 1 } },
      ] as never);
      const userCreateSpy = jest
        .spyOn(prisma.user, 'create')
        .mockResolvedValue(createdParentRow as never);
      const tokenCreateSpy = jest
        .spyOn(prisma.passwordResetToken, 'create')
        .mockResolvedValue({} as never);
      const mailSpy = jest.spyOn(mailService, 'send').mockResolvedValueOnce();

      const before = Date.now();
      const res = await request(app)
        .post('/api/v1/admin/parents')
        .set(adminAuth)
        .send({
          fullName: 'Nguyễn <Admin>',
          email: 'Parent.New@SchoolCoin.Local',
          phone: '0901234567',
          studentIds: [studentId1, studentId2, studentId1],
        })
        .expect(201);
      const after = Date.now();

      expect(res.body).toEqual({
        ...createdParentRow,
        createdAt: createdParentRow.createdAt.toISOString(),
      });
      expect(userCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            role: Role.PARENT,
            email: 'parent.new@schoolcoin.local',
            mustChangePassword: true,
            children: {
              create: [{ studentId: studentId1 }, { studentId: studentId2 }],
            },
          }),
        }),
      );

      expect(mailSpy).toHaveBeenCalledTimes(1);
      const [to, , html] = mailSpy.mock.calls[0]!;
      expect(to).toBe('parent.new@schoolcoin.local');
      expect(html).toContain('Nguyễn &#60;Admin&#62;');
      expect(html).not.toContain('<Admin>');
      const tokenMatch = html.match(/\/reset-password\?token=([A-Za-z0-9_-]{43})/);
      expect(tokenMatch).not.toBeNull();

      const tokenArg = tokenCreateSpy.mock.calls[0]![0].data;
      expect(tokenArg.tokenHash).toBe(sha256(tokenMatch![1]!));
      const expiresMs = (tokenArg.expiresAt as Date).getTime();
      const expectedMs = RULES.PASSWORD_SETUP_HOURS * 60 * 60_000;
      expect(expiresMs).toBeGreaterThanOrEqual(before + expectedMs - 1000);
      expect(expiresMs).toBeLessThanOrEqual(after + expectedMs + 1000);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'PARENT_CREATED',
            entity: 'User',
            entityId: parentId1,
          }),
        }),
      );

      // Best-effort SMTP: mail outage logs error without aborting account creation.
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      jest
        .spyOn(prisma.student, 'findMany')
        .mockResolvedValueOnce([{ id: studentId1, _count: { parents: 0 } }] as never);
      mailSpy.mockRejectedValueOnce(new Error('SMTP down'));

      await request(app)
        .post('/api/v1/admin/parents')
        .set(adminAuth)
        .send({
          fullName: 'Nguyễn Phụ Huynh',
          email: 'parent.new@schoolcoin.local',
          studentIds: [studentId1],
        })
        .expect(201);
      expect(errorSpy).toHaveBeenCalledWith(
        '[families] Could not send parent password setup email',
      );
    });
  });

  describe('enforce validation, student existence, max-2-parents, and unique email', () => {
    it('rejects invalid body (400), unknown students (404), >2 parents (422), and duplicate emails (409) (US-ADM-04-AC2, US-ADM-04-AC3)', async () => {
      await request(app)
        .post('/api/v1/admin/parents')
        .set(adminAuth)
        .send({ fullName: 'Test', email: 'not-an-email', studentIds: [studentId1] })
        .expect(400);

      await request(app)
        .post('/api/v1/admin/parents')
        .set(adminAuth)
        .send({ fullName: 'Test', email: 'ok@schoolcoin.local', studentIds: [] })
        .expect(400);

      jest.spyOn(prisma, '$transaction').mockImplementation(async (work) => work(prisma));

      jest.spyOn(prisma.student, 'findMany').mockResolvedValueOnce([] as never);
      await request(app)
        .post('/api/v1/admin/parents')
        .set(adminAuth)
        .send({
          fullName: 'Test',
          email: 'a@schoolcoin.local',
          studentIds: [studentId1],
        })
        .expect(404);

      jest
        .spyOn(prisma.student, 'findMany')
        .mockResolvedValueOnce([{ id: studentId1, _count: { parents: 2 } }] as never);
      const limit = await request(app)
        .post('/api/v1/admin/parents')
        .set(adminAuth)
        .send({
          fullName: 'Third Parent',
          email: 'third@schoolcoin.local',
          studentIds: [studentId1],
        })
        .expect(422);
      expect(limit.body.error.code).toBe('PARENT_LIMIT_REACHED');

      jest
        .spyOn(prisma.student, 'findMany')
        .mockResolvedValueOnce([{ id: studentId1, _count: { parents: 0 } }] as never);
      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '6.19.3',
        meta: { target: ['email'] },
      });
      jest.spyOn(prisma.user, 'create').mockRejectedValueOnce(p2002);
      const dup = await request(app)
        .post('/api/v1/admin/parents')
        .set(adminAuth)
        .send({
          fullName: 'Dup',
          email: 'parent.new@schoolcoin.local',
          studentIds: [studentId1],
        })
        .expect(409);
      expect(dup.body.error.code).toBe('EMAIL_TAKEN');
    });
  });

  describe('link an existing parent enforcing max 2 parents and no duplicates (FR-FAM-03)', () => {
    it('links valid parent with audit and rejects missing student/parent (404), non-parent (400), duplicate (409), and 3rd parent (422) (US-ADM-04-AC3, US-ADM-04-AC4)', async () => {
      jest.spyOn(prisma, '$transaction').mockImplementation(async (work) => work(prisma));

      // Unknown student -> 404
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce(null);
      await request(app)
        .post(`/api/v1/admin/students/${studentId1}/parents`)
        .set(adminAuth)
        .send({ parentId: parentId2 })
        .expect(404);

      // Unknown parent -> 404
      jest
        .spyOn(prisma.student, 'findUnique')
        .mockResolvedValueOnce({ id: studentId1, parents: [] } as never);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce(null);
      await request(app)
        .post(`/api/v1/admin/students/${studentId1}/parents`)
        .set(adminAuth)
        .send({ parentId: parentId2 })
        .expect(404);

      // Valid second parent -> 201 + audit
      const linkedAt = new Date('2026-02-02T00:00:00.000Z');
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        id: studentId1,
        parents: [{ parentId: parentId1 }],
      } as never);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce({
        ...createdParentRow,
        id: parentId2,
      } as never);
      jest.spyOn(prisma.parentStudent, 'create').mockResolvedValueOnce({
        studentId: studentId1,
        parentId: parentId2,
        linkedAt,
      } as never);

      const ok = await request(app)
        .post(`/api/v1/admin/students/${studentId1}/parents`)
        .set(adminAuth)
        .send({ parentId: parentId2 })
        .expect(201);
      expect(ok.body).toMatchObject({
        id: parentId2,
        fullName: createdParentRow.fullName,
        linkedAt: linkedAt.toISOString(),
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'PARENT_LINKED',
            entity: 'Student',
          }),
        }),
      );

      // Already linked -> 409 ALREADY_LINKED
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        id: studentId1,
        parents: [{ parentId: parentId1 }],
      } as never);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce(createdParentRow as never);
      const already = await request(app)
        .post(`/api/v1/admin/students/${studentId1}/parents`)
        .set(adminAuth)
        .send({ parentId: parentId1 })
        .expect(409);
      expect(already.body.error.code).toBe('ALREADY_LINKED');

      // Already 2 parents -> 422 PARENT_LIMIT_REACHED
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        id: studentId1,
        parents: [{ parentId: parentId1 }, { parentId: parentId2 }],
      } as never);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce({
        ...createdParentRow,
        id: parentId3,
      } as never);
      const full = await request(app)
        .post(`/api/v1/admin/students/${studentId1}/parents`)
        .set(adminAuth)
        .send({ parentId: parentId3 })
        .expect(422);
      expect(full.body.error.code).toBe('PARENT_LIMIT_REACHED');

      // Non-parent account -> 400
      jest.spyOn(prisma.student, 'findUnique').mockResolvedValueOnce({
        id: studentId1,
        parents: [],
      } as never);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce({
        ...createdParentRow,
        id: parentId3,
        role: Role.CASHIER,
      } as never);
      await request(app)
        .post(`/api/v1/admin/students/${studentId1}/parents`)
        .set(adminAuth)
        .send({ parentId: parentId3 })
        .expect(400);
    });
  });

  describe('unlink a parent from a student (FR-FAM-05)', () => {
    it('400s malformed ids, 404s missing links, and deletes existing link (204) with audit (US-ADM-04-AC5)', async () => {
      await request(app)
        .delete(`/api/v1/admin/students/bad-id/parents/${parentId1}`)
        .set(adminAuth)
        .expect(400);
      await request(app)
        .delete(`/api/v1/admin/students/${studentId1}/parents/bad-id`)
        .set(adminAuth)
        .expect(400);

      jest.spyOn(prisma.parentStudent, 'deleteMany').mockResolvedValueOnce({ count: 0 });
      await request(app)
        .delete(`/api/v1/admin/students/${studentId1}/parents/${parentId1}`)
        .set(adminAuth)
        .expect(404);

      jest.spyOn(prisma.parentStudent, 'deleteMany').mockResolvedValueOnce({ count: 1 });
      await request(app)
        .delete(`/api/v1/admin/students/${studentId1}/parents/${parentId1}`)
        .set(adminAuth)
        .expect(204, '');
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'PARENT_UNLINKED',
            entity: 'Student',
          }),
        }),
      );
    });
  });
});
