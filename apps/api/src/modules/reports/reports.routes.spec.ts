import { OrderStatus, Role } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { reportsRouter } from './reports.routes';

jest.mock('../../prisma', () => ({ prisma: { order: { findMany: jest.fn() } } }));

describe('sales report (FR-RPT-01)', () => {
  const server = express().use('/api/v1', reportsRouter).use(errorHandler);
  const findOrders = prisma.order.findMany as jest.Mock;
  const path = '/api/v1/admin/reports/sales?from=2026-10-01&to=2026-10-02';
  const as = (role: Role) =>
    `Bearer ${jwt.sign({ sub: role, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`;

  beforeEach(() => {
    findOrders.mockReset();
    findOrders.mockResolvedValue([
      {
        createdAt: new Date('2026-09-30T17:00:00Z'),
        totalCredits: 60,
        status: OrderStatus.COMPLETED,
        items: [
          {
            menuItemId: 'rice',
            nameSnapshot: 'Cơm gà',
            quantity: 2,
            unitPriceCredits: 30,
            menuItem: { category: { id: 'food', name: 'Đồ ăn' } },
          },
        ],
      },
      {
        createdAt: new Date('2026-10-01T16:59:59Z'),
        totalCredits: 40,
        status: OrderStatus.COMPLETED,
        items: [
          {
            menuItemId: 'rice',
            nameSnapshot: 'Cơm gà phần lớn',
            quantity: 1,
            unitPriceCredits: 40,
            menuItem: { category: { id: 'food', name: 'Đồ ăn' } },
          },
        ],
      },
      {
        createdAt: new Date('2026-10-02T15:00:00Z'),
        totalCredits: 120,
        status: OrderStatus.VOIDED,
        items: [
          {
            menuItemId: 'rice',
            nameSnapshot: 'Cơm gà phần lớn',
            quantity: 3,
            unitPriceCredits: 40,
            menuItem: { category: { id: 'food', name: 'Đồ ăn' } },
          },
        ],
      },
    ]);
  });

  it('groups completed sales by Vietnamese day, item and category using sale snapshots', async () => {
    const response = await request(server).get(path).set('Authorization', as(Role.CAFE_MANAGER));
    expect(response.status).toBe(200);
    expect(findOrders).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          createdAt: {
            gte: new Date('2026-09-30T17:00:00Z'),
            lt: new Date('2026-10-02T17:00:00Z'),
          },
        },
      }),
    );
    expect(response.body).toEqual({
      from: '2026-10-01',
      to: '2026-10-02',
      totalCredits: 100,
      orderCount: 2,
      voidedCount: 1,
      byDay: [
        { date: '2026-10-01', totalCredits: 100, orderCount: 2 },
        { date: '2026-10-02', totalCredits: 0, orderCount: 0 },
      ],
      byItem: [{ menuItemId: 'rice', name: 'Cơm gà', quantity: 3, totalCredits: 100 }],
      byCategory: [{ categoryId: 'food', name: 'Đồ ăn', totalCredits: 100 }],
    });
  });

  it('exports the same daily totals as plain CSV for the admin download', async () => {
    const response = await request(server)
      .get(`${path}&format=csv`)
      .set('Authorization', as(Role.ACCOUNTANT))
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    expect(response.text).toBe(
      'date,orders,total_credits,total_vnd\n2026-10-01,2,100,100000\n2026-10-02,0,0,0',
    );
  });

  it('rejects unauthenticated, forbidden and reversed-date requests before querying orders', async () => {
    await request(server).get(path).expect(401);
    await request(server)
      .get(`${path}&format=csv`)
      .set('Authorization', as(Role.PARENT))
      .expect(403);
    await request(server)
      .get('/api/v1/admin/reports/sales?from=2026-10-02&to=2026-10-01')
      .set('Authorization', as(Role.ADMIN))
      .expect(400);
    expect(findOrders).not.toHaveBeenCalled();
  });
});
