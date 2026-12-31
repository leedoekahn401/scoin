import { Role } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { vnToday } from '../../common/utils/vn-day';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { menuRouter } from './menu.routes';
import { MenuService } from './menu.service';

const app = express().use(express.json()).use('/api/v1', menuRouter).use(errorHandler);

const as = (id: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ sub: id, email: `${role.toLowerCase()}@schoolcoin.local`, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`,
});

const adminAuth = as('11111111-1111-4111-8111-111111111111', Role.ADMIN);
const managerAuth = as('22222222-2222-4222-8222-222222222222', Role.CAFE_MANAGER);
const cashierAuth = as('33333333-3333-4333-8333-333333333333', Role.CASHIER);
const parentAuth = as('44444444-4444-4444-8444-444444444444', Role.PARENT);
const accountantAuth = as('55555555-5555-4555-8555-555555555555', Role.ACCOUNTANT);

const categoryRow = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  name: 'Món chính',
  sortOrder: 0,
  archived: false,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const secondCategoryRow = {
  ...categoryRow,
  id: 'cccc3333-3333-4333-8333-333333333333',
  name: 'Đồ uống',
  sortOrder: 1,
};

const itemRow = {
  id: 'bbbb2222-2222-4222-8222-222222222222',
  categoryId: categoryRow.id,
  name: 'Cơm gà',
  priceCredits: 30,
  imageUrl: null as string | null,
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

describe('Admin menu routes (FR-MENU-01..03, BR-13)', () => {
  describe('restrict menu administration to CAFE_MANAGER and ADMIN', () => {
    it('rejects unauthenticated callers with 401 and PARENT, CASHIER, ACCOUNTANT with 403 (US-AUTH-01-AC4)', async () => {
      await request(app).get('/api/v1/admin/menu/categories').expect(401);
      await request(app).get('/api/v1/admin/menu/categories').set(parentAuth).expect(403);
      await request(app).get('/api/v1/admin/menu/categories').set(cashierAuth).expect(403);
      await request(app).get('/api/v1/admin/menu/categories').set(accountantAuth).expect(403);
    });
  });

  describe('list categories with nested items and ISO soldOutDate', () => {
    it('GET /api/v1/admin/menu/categories returns ordered categories with ISO soldOutDate', async () => {
      const soldDate = new Date('2026-12-03T00:00:00.000Z');
      const findMany = jest.spyOn(prisma.menuCategory, 'findMany').mockResolvedValue([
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
      expect(findMany).toHaveBeenCalledWith({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { items: { orderBy: [{ name: 'asc' }, { id: 'asc' }] } },
      });
    });
  });

  describe('create category with auto-incremented or explicit sortOrder and audit', () => {
    it('assigns max(sortOrder)+1 when omitted, starts at 0 when table is empty, and audits creation', async () => {
      jest
        .spyOn(prisma.menuCategory, 'aggregate')
        .mockResolvedValueOnce({ _max: { sortOrder: 3 } } as never)
        .mockResolvedValueOnce({ _max: { sortOrder: null } } as never);
      const createSpy = jest
        .spyOn(prisma.menuCategory, 'create')
        .mockResolvedValueOnce({ ...categoryRow, name: 'Đồ uống', sortOrder: 4 } as never)
        .mockResolvedValueOnce({ ...categoryRow, name: 'Món mới', sortOrder: 0 } as never);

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
      expect(createSpy).toHaveBeenNthCalledWith(1, { data: { name: 'Đồ uống', sortOrder: 4 } });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'MENU_CATEGORY_CREATED',
            entity: 'MenuCategory',
          }),
        }),
      );

      const first = await request(app)
        .post('/api/v1/admin/menu/categories')
        .set(adminAuth)
        .send({ name: 'Món mới' })
        .expect(201);
      expect(first.body.sortOrder).toBe(0);
      expect(createSpy).toHaveBeenNthCalledWith(2, { data: { name: 'Món mới', sortOrder: 0 } });
    });

    it('honors explicit sortOrder without running aggregate query', async () => {
      const aggregateSpy = jest.spyOn(prisma.menuCategory, 'aggregate');
      const createSpy = jest
        .spyOn(prisma.menuCategory, 'create')
        .mockResolvedValue({ ...categoryRow, name: 'Tráng miệng', sortOrder: 10 } as never);

      const res = await request(app)
        .post('/api/v1/admin/menu/categories')
        .set(managerAuth)
        .send({ name: 'Tráng miệng', sortOrder: 10 })
        .expect(201);

      expect(res.body.sortOrder).toBe(10);
      expect(aggregateSpy).not.toHaveBeenCalled();
      expect(createSpy).toHaveBeenCalledWith({ data: { name: 'Tráng miệng', sortOrder: 10 } });
    });
  });

  describe('update or archive category with 400/404 handling and audit', () => {
    it('rejects malformed id (400), missing category (404), and updates name/sortOrder/archived with audit', async () => {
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
      const updateSpy = jest.spyOn(prisma.menuCategory, 'update').mockResolvedValue({
        ...categoryRow,
        name: 'Món nóng',
        sortOrder: 2,
        archived: true,
      } as never);

      const res = await request(app)
        .patch(`/api/v1/admin/menu/categories/${categoryRow.id}`)
        .set(managerAuth)
        .send({ name: 'Món nóng', sortOrder: 2, archived: true })
        .expect(200);

      expect(res.body).toMatchObject({ name: 'Món nóng', sortOrder: 2, archived: true });
      expect(updateSpy).toHaveBeenCalledWith({
        where: { id: categoryRow.id },
        data: { name: 'Món nóng', sortOrder: 2, archived: true },
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'MENU_CATEGORY_UPDATED',
            entity: 'MenuCategory',
            entityId: categoryRow.id,
          }),
        }),
      );
    });
  });

  describe('filter menu items by categoryId, archived and available', () => {
    it('GET /api/v1/admin/menu/items forwards query filters to Prisma', async () => {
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
  });

  describe('create menu item with price validation, category check and defaults', () => {
    it('validates positive priceCredits, verifies category exists, normalizes empty imageUrl, and audits (US-MGR-01-AC2)', async () => {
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
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'MENU_ITEM_CREATED',
            entity: 'MenuItem',
            entityId: itemRow.id,
          }),
        }),
      );
    });

    it('saves a new category and item with name, category, price, image and availability and lists them (US-MGR-01-AC1)', async () => {
      const savedCategory = { ...categoryRow, name: 'Tráng miệng', sortOrder: 2 };
      const savedItem = {
        ...itemRow,
        categoryId: savedCategory.id,
        name: 'Sữa chua',
        priceCredits: 15,
        imageUrl: 'https://cdn.schoolcoin.local/yogurt.jpg',
        available: false,
      };
      jest.spyOn(prisma.menuCategory, 'aggregate').mockResolvedValueOnce({
        _max: { sortOrder: 1 },
      } as never);
      jest.spyOn(prisma.menuCategory, 'create').mockResolvedValueOnce(savedCategory as never);
      jest.spyOn(prisma.menuCategory, 'findUnique').mockResolvedValueOnce(savedCategory as never);
      const createItemSpy = jest
        .spyOn(prisma.menuItem, 'create')
        .mockResolvedValueOnce(savedItem as never);
      jest
        .spyOn(prisma.menuCategory, 'findMany')
        .mockResolvedValueOnce([{ ...savedCategory, items: [savedItem] }] as never);

      const catRes = await request(app)
        .post('/api/v1/admin/menu/categories')
        .set(managerAuth)
        .send({ name: 'Tráng miệng' })
        .expect(201);
      expect(catRes.body).toMatchObject({ id: savedCategory.id, name: 'Tráng miệng' });

      const itemRes = await request(app)
        .post('/api/v1/admin/menu/items')
        .set(managerAuth)
        .send({
          categoryId: savedCategory.id,
          name: 'Sữa chua',
          priceCredits: 15,
          imageUrl: 'https://cdn.schoolcoin.local/yogurt.jpg',
          available: false,
        })
        .expect(201);
      expect(createItemSpy).toHaveBeenCalledWith({
        data: {
          categoryId: savedCategory.id,
          name: 'Sữa chua',
          priceCredits: 15,
          imageUrl: 'https://cdn.schoolcoin.local/yogurt.jpg',
          available: false,
        },
      });
      expect(itemRes.body).toMatchObject({
        id: savedItem.id,
        categoryId: savedCategory.id,
        name: 'Sữa chua',
        priceCredits: 15,
        imageUrl: 'https://cdn.schoolcoin.local/yogurt.jpg',
        available: false,
      });

      const listRes = await request(app)
        .get('/api/v1/admin/menu/categories')
        .set(managerAuth)
        .expect(200);
      expect(listRes.body).toEqual([
        {
          id: savedCategory.id,
          name: 'Tráng miệng',
          sortOrder: 2,
          archived: false,
          items: [
            {
              id: savedItem.id,
              categoryId: savedCategory.id,
              name: 'Sữa chua',
              priceCredits: 15,
              imageUrl: 'https://cdn.schoolcoin.local/yogurt.jpg',
              available: false,
              soldOutDate: null,
              archived: false,
            },
          ],
        },
      ]);
    });
  });

  describe('update menu item price, category, availability, or archive flag', () => {
    it('updates price and records audit log (FR-MENU-02, BR-13)', async () => {
      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValueOnce(itemRow as never);
      jest
        .spyOn(prisma.menuItem, 'update')
        .mockResolvedValueOnce({ ...itemRow, priceCredits: 35 } as never);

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

    it('returns 404 when item or target category is missing and moves category / clears imageUrl when valid', async () => {
      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValueOnce(null);
      await request(app)
        .patch(`/api/v1/admin/menu/items/${itemRow.id}`)
        .set(managerAuth)
        .send({ priceCredits: 40 })
        .expect(404);

      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValueOnce(itemRow as never);
      jest.spyOn(prisma.menuCategory, 'findUnique').mockResolvedValueOnce(null);
      await request(app)
        .patch(`/api/v1/admin/menu/items/${itemRow.id}`)
        .set(managerAuth)
        .send({ categoryId: secondCategoryRow.id })
        .expect(404);

      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValueOnce(itemRow as never);
      jest
        .spyOn(prisma.menuCategory, 'findUnique')
        .mockResolvedValueOnce(secondCategoryRow as never);
      const updateSpy = jest.spyOn(prisma.menuItem, 'update').mockResolvedValueOnce({
        ...itemRow,
        categoryId: secondCategoryRow.id,
        imageUrl: null,
        available: false,
        archived: true,
      } as never);

      const res = await request(app)
        .patch(`/api/v1/admin/menu/items/${itemRow.id}`)
        .set(managerAuth)
        .send({
          categoryId: secondCategoryRow.id,
          imageUrl: '',
          available: false,
          archived: true,
        })
        .expect(200);

      expect(res.body).toMatchObject({
        categoryId: secondCategoryRow.id,
        imageUrl: null,
        available: false,
        archived: true,
      });
      expect(updateSpy).toHaveBeenCalledWith({
        where: { id: itemRow.id },
        data: {
          categoryId: secondCategoryRow.id,
          imageUrl: null,
          available: false,
          archived: true,
        },
      });
    });
  });

  describe('edit a category or an item and keep the fields that were not sent', () => {
    it('shows the new category name and the new item name, category, image and availability, and keeps the rest (US-MGR-01-AC6)', async () => {
      const categories = [{ ...categoryRow }, { ...secondCategoryRow }];
      const item = { ...itemRow };
      type Update = { where: { id: string }; data: object };
      jest
        .spyOn(prisma.menuCategory, 'findUnique')
        .mockImplementation((({ where }: Update) =>
          Promise.resolve(categories.find((c) => c.id === where.id) ?? null)) as never);
      jest.spyOn(prisma.menuCategory, 'update').mockImplementation((({ where, data }: Update) =>
        Promise.resolve(
          Object.assign(
            categories.find((c) => c.id === where.id)!,
            data,
          ),
        )) as never);
      jest
        .spyOn(prisma.menuCategory, 'findMany')
        .mockImplementation((() =>
          Promise.resolve(
            categories.map((c) => ({ ...c, items: item.categoryId === c.id ? [item] : [] })),
          )) as never);
      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValue(itemRow as never);
      jest
        .spyOn(prisma.menuItem, 'update')
        .mockImplementation((({ data }: Update) =>
          Promise.resolve(Object.assign(item, data))) as never);

      const itemEdit = {
        name: 'Trà đào',
        categoryId: secondCategoryRow.id,
        imageUrl: 'https://cdn.schoolcoin.local/tea.jpg',
        available: false,
      };
      await request(app)
        .patch(`/api/v1/admin/menu/categories/${categoryRow.id}`)
        .set(managerAuth)
        .send({ name: 'Món nóng' })
        .expect(200);
      await request(app)
        .patch(`/api/v1/admin/menu/items/${itemRow.id}`)
        .set(managerAuth)
        .send(itemEdit)
        .expect(200);

      const { body } = await request(app)
        .get('/api/v1/admin/menu/categories')
        .set(managerAuth)
        .expect(200);
      expect(body).toEqual([
        { id: categoryRow.id, name: 'Món nóng', sortOrder: 0, archived: false, items: [] },
        {
          id: secondCategoryRow.id,
          name: 'Đồ uống',
          sortOrder: 1,
          archived: false,
          items: [
            { id: itemRow.id, ...itemEdit, priceCredits: 30, soldOutDate: null, archived: false },
          ],
        },
      ]);
    });
  });

  describe('mark and clear daily sold-out using Asia/Ho_Chi_Minh day (FR-MENU-03, BR-03)', () => {
    it('POST marks item sold out for VN today, DELETE clears it, and missing items return 404 (US-MGR-02-AC3)', async () => {
      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValueOnce(null);
      await request(app)
        .post(`/api/v1/admin/menu/items/${itemRow.id}/sold-out`)
        .set(managerAuth)
        .expect(404);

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

    it('computes soldOutDate in Asia/Ho_Chi_Minh across UTC midnight boundary (BR-03)', async () => {
      const utcEveningNextVnDay = new Date('2026-03-01T18:30:00.000Z'); // 01:30 VN on 2026-03-02
      jest.spyOn(prisma.menuItem, 'findUnique').mockResolvedValueOnce(itemRow as never);
      const updateSpy = jest
        .spyOn(prisma.menuItem, 'update')
        .mockImplementation(((args: { data: { soldOutDate: Date | null } }) =>
          Promise.resolve({ ...itemRow, soldOutDate: args.data.soldOutDate })) as never);

      const service = new MenuService(prisma);
      const updated = await service.setSoldOut(itemRow.id, true, utcEveningNextVnDay);

      expect(updated.soldOutDate).toBe('2026-03-02');
      expect(updateSpy).toHaveBeenCalledWith({
        where: { id: itemRow.id },
        data: { soldOutDate: new Date('2026-03-02T00:00:00.000Z') },
      });
    });
  });
});
