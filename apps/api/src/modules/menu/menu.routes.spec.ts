import { Role } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { vnToday } from '../../common/utils/vn-day';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { menuRouter } from './menu.routes';

const app = express().use(express.json()).use('/api/v1', menuRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const adminAuth = as('11111111-1111-4111-8111-111111111111', Role.ADMIN);
const managerAuth = as('22222222-2222-4222-8222-222222222222', Role.CAFE_MANAGER);
const cashierAuth = as('33333333-3333-4333-8333-333333333333', Role.CASHIER);
const parentAuth = as('44444444-4444-4444-8444-444444444444', Role.PARENT);

const categoryRow = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  name: 'Món chính',
  sortOrder: 0,
  archived: false,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const itemRow = {
  id: 'bbbb2222-2222-4222-8222-222222222222',
  categoryId: categoryRow.id,
  name: 'Cơm gà',
  priceCredits: 30,
  imageUrl: null,
  available: true,
  soldOutDate: null as Date | null,
  archived: false,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

beforeEach(() => {
  jest.spyOn(prisma.auditLog, 'create').mockResolvedValue({} as never);
});

afterEach(() => jest.restoreAllMocks());

describe('Admin menu routes (FR-MENU-01..03)', () => {
  describe('authorization', () => {
    it('rejects unauthenticated callers with 401 and non-manager/admin roles with 403', async () => {
      await request(app).get('/api/v1/admin/menu/categories').expect(401);
      await request(app).get('/api/v1/admin/menu/categories').set(parentAuth).expect(403);
      await request(app).get('/api/v1/admin/menu/categories').set(cashierAuth).expect(403);
    });
  });

  describe('categories', () => {
    it('GET /api/v1/admin/menu/categories returns categories with nested items and ISO soldOutDate', async () => {
      const soldDate = new Date('2026-12-03T00:00:00.000Z');
      jest.spyOn(prisma.menuCategory, 'findMany').mockResolvedValue([
        {
          ...categoryRow,
          items: [{ ...itemRow, soldOutDate: soldDate }],
        },
      ] as never);

      const res = await request(app)
        .get('/api/v1/admin/menu/categories')
        .set(managerAuth)
        .expect(200);

      expect(res.body).toEqual([
        {
          id: categoryRow.id,
          name: categoryRow.name,
          sortOrder: 0,
          archived: false,
          items: [
            {
              id: itemRow.id,
              categoryId: categoryRow.id,
              name: itemRow.name,
              priceCredits: 30,
              imageUrl: null,
              available: true,
              soldOutDate: '2026-12-03',
              archived: false,
            },
          ],
        },
      ]);
    });

    it('POST /api/v1/admin/menu/categories assigns next sortOrder when omitted', async () => {
      jest
        .spyOn(prisma.menuCategory, 'aggregate')
        .mockResolvedValue({ _max: { sortOrder: 3 } } as never);
      const createSpy = jest
        .spyOn(prisma.menuCategory, 'create')
        .mockResolvedValue({ ...categoryRow, name: 'Đồ uống', sortOrder: 4 } as never);

      const res = await request(app)
        .post('/api/v1/admin/menu/categories')
        .set(adminAuth)
        .send({ name: '  Đồ uống  ' })
        .expect(201);

      expect(res.body).toEqual({
        id: categoryRow.id,
        name: 'Đồ uống',
        sortOrder: 4,
        archived: false,
      });
      expect(createSpy).toHaveBeenCalledWith({ data: { name: 'Đồ uống', sortOrder: 4 } });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'MENU_CATEGORY_CREATED',
            entity: 'MenuCategory',
          }),
        }),
      );
    });

    it('PATCH /api/v1/admin/menu/categories/:id updates category and handles 400/404', async () => {
      await request(app)
        .patch('/api/v1/admin/menu/categories/bad-id')
        .set(managerAuth)
        .send({ archived: true })
        .expect(400);

      jest.spyOn(prisma.menuCategory, 'findUnique').mockResolvedValueOnce(null);
      await request(app)
        .patch(`/api/v1/admin/menu/categories/${categoryRow.id}`)
        .set(managerAuth)
        .send({ archived: true })
        .expect(404);

      jest.spyOn(prisma.menuCategory, 'findUnique').mockResolvedValueOnce(categoryRow as never);
      jest
        .spyOn(prisma.menuCategory, 'update')
        .mockResolvedValue({ ...categoryRow, archived: true } as never);

      const res = await request(app)
        .patch(`/api/v1/admin/menu/categories/${categoryRow.id}`)
        .set(managerAuth)
        .send({ archived: true })
        .expect(200);

      expect(res.body.archived).toBe(true);
    });
  });

  describe('items', () => {
    it('GET /api/v1/admin/menu/items filters by categoryId, archived and available', async () => {
      const findMany = jest
        .spyOn(prisma.menuItem, 'findMany')
        .mockResolvedValue([itemRow] as never);

      const res = await request(app)
        .get(`/api/v1/admin/menu/items?categoryId=${categoryRow.id}&archived=false&available=true`)
        .set(managerAuth)
        .expect(200);

      expect(res.body).toHaveLength(1);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            categoryId: categoryRow.id,
            archived: false,
            available: true,
          },
        }),
      );
    });

    it('POST /api/v1/admin/menu/items validates input, checks category exists, and creates item (US-MGR-01-AC2)', async () => {
      await request(app)
        .post('/api/v1/admin/menu/items')
        .set(managerAuth)
        .send({ categoryId: categoryRow.id, name: 'Cơm gà', priceCredits: 0 })
        .expect(400);

      jest.spyOn(prisma.menuCategory, 'findUnique').mockResolvedValueOnce(null);
      await request(app)
        .post('/api/v1/admin/menu/items')
        .set(managerAuth)
        .send({ categoryId: categoryRow.id, name: 'Cơm gà', priceCredits: 30 })
        .expect(404);

      jest.spyOn(prisma.menuCategory, 'findUnique').mockResolvedValueOnce(categoryRow as never);
      const createSpy = jest.spyOn(prisma.menuItem, 'create').mockResolvedValue(itemRow as never);

      const res = await request(app)
        .post('/api/v1/admin/menu/items')
        .set(managerAuth)
        .send({
          categoryId: categoryRow.id,
          name: 'Cơm gà',
          priceCredits: 30,
          imageUrl: '',
        })
        .expect(201);

      expect(res.body).toMatchObject({ id: itemRow.id, name: 'Cơm gà', priceCredits: 30 });
      expect(createSpy).toHaveBeenCalledWith({
        data: {
          categoryId: categoryRow.id,
          name: 'Cơm gà',
          priceCredits: 30,
          imageUrl: null,
          available: true,
        },
      });
    });

    it('PATCH /api/v1/admin/menu/items/:id updates price and records audit log', async () => {
      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValue(itemRow as never);
      jest
        .spyOn(prisma.menuItem, 'update')
        .mockResolvedValue({ ...itemRow, priceCredits: 35 } as never);

      const res = await request(app)
        .patch(`/api/v1/admin/menu/items/${itemRow.id}`)
        .set(managerAuth)
        .send({ priceCredits: 35 })
        .expect(200);

      expect(res.body.priceCredits).toBe(35);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'MENU_ITEM_UPDATED',
            entity: 'MenuItem',
            entityId: itemRow.id,
          }),
        }),
      );
    });
  });

  describe('sold-out (FR-MENU-03)', () => {
    it('POST marks item sold out for today (VN calendar day) and DELETE clears it (US-MGR-02-AC3)', async () => {
      const today = vnToday();
      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValue(itemRow as never);
      const updateSpy = jest
        .spyOn(prisma.menuItem, 'update')
        .mockResolvedValueOnce({ ...itemRow, soldOutDate: today } as never)
        .mockResolvedValueOnce({ ...itemRow, soldOutDate: null } as never);

      const marked = await request(app)
        .post(`/api/v1/admin/menu/items/${itemRow.id}/sold-out`)
        .set(managerAuth)
        .expect(200);
      expect(marked.body.soldOutDate).toBe(today.toISOString().slice(0, 10));
      expect(updateSpy).toHaveBeenNthCalledWith(1, {
        where: { id: itemRow.id },
        data: { soldOutDate: expect.any(Date) },
      });

      const cleared = await request(app)
        .delete(`/api/v1/admin/menu/items/${itemRow.id}/sold-out`)
        .set(managerAuth)
        .expect(200);
      expect(cleared.body.soldOutDate).toBeNull();
      expect(updateSpy).toHaveBeenNthCalledWith(2, {
        where: { id: itemRow.id },
        data: { soldOutDate: null },
      });
    });
  });
});
