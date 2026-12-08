import { LedgerType, OrderStatus, Role } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { reportsRouter } from './reports.routes';

jest.mock('../../prisma', () => ({
  prisma: { order: { findMany: jest.fn() }, ledgerTransaction: { findMany: jest.fn() } },
}));

const server = express().use('/api/v1', reportsRouter).use(errorHandler);
const as = (role: Role) =>
  `Bearer ${jwt.sign({ sub: role, role }, config.jwt.accessSecret, { expiresIn: '1m' })}`;

describe('sales report (FR-RPT-01)', () => {
  const findOrders = prisma.order.findMany as jest.Mock;
  const path = '/api/v1/admin/reports/sales?from=2026-10-01&to=2026-10-02';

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

describe('top-up report (FR-RPT-02)', () => {
  const findPostings = prisma.ledgerTransaction.findMany as jest.Mock;
  const path = '/api/v1/admin/reports/topups';
  const range = { from: '2026-10-01', to: '2026-10-03' };

  beforeEach(() => {
    findPostings.mockReset();
    findPostings.mockResolvedValue([
      {
        type: LedgerType.TOPUP_SEPAY,
        amountCredits: 70,
        createdAt: new Date('2026-09-30T17:00:00Z'),
      },
      {
        type: LedgerType.TOPUP_CASH,
        amountCredits: 25,
        createdAt: new Date('2026-10-01T16:59:59Z'),
      },
      {
        type: LedgerType.TOPUP_SEPAY,
        amountCredits: 30,
        createdAt: new Date('2026-10-01T17:00:00Z'),
      },
    ]);
  });

  it('counts each posted top-up once, grouping credited amounts by method and Vietnam day', async () => {
    const response = await request(server)
      .get(path)
      .query(range)
      .set('Authorization', as(Role.ACCOUNTANT))
      .expect(200);

    expect(findPostings).toHaveBeenCalledWith({
      where: {
        type: { in: [LedgerType.TOPUP_SEPAY, LedgerType.TOPUP_CASH] },
        createdAt: {
          gte: new Date('2026-09-30T17:00:00Z'),
          lt: new Date('2026-10-03T17:00:00Z'),
        },
      },
      select: { type: true, amountCredits: true, createdAt: true },
    });
    expect(response.body).toEqual({
      ...range,
      totalCredits: 125,
      byMethod: [
        { method: 'SEPAY', totalCredits: 100, count: 2 },
        { method: 'CASH', totalCredits: 25, count: 1 },
      ],
      byDay: [
        { date: '2026-10-01', sepayCredits: 70, cashCredits: 25 },
        { date: '2026-10-02', sepayCredits: 30, cashCredits: 0 },
        { date: '2026-10-03', sepayCredits: 0, cashCredits: 0 },
      ],
    });
  });

  it('exports both payment methods and their daily total as plain CSV', async () => {
    const response = await request(server)
      .get(path)
      .query({ ...range, format: 'csv' })
      .set('Authorization', as(Role.ADMIN))
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    expect(response.text).toBe(
      'date,sepay_credits,cash_credits,total_credits\n2026-10-01,70,25,95\n2026-10-02,30,0,30\n2026-10-03,0,0,0',
    );
  });

  it('validates the date range and enforces finance permissions before reading the ledger', async () => {
    await request(server).get(path).query(range).expect(401);
    await request(server)
      .get(path)
      .query({ ...range, format: 'csv' })
      .set('Authorization', as(Role.CAFE_MANAGER))
      .expect(403);
    await request(server)
      .get(path)
      .query({ from: range.to, to: range.from })
      .set('Authorization', as(Role.ACCOUNTANT))
      .expect(400);
    expect(findPostings).not.toHaveBeenCalled();
  });
});
