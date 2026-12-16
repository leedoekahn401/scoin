import { Prisma, WalletKind } from '@prisma/client';
import { LedgerType, OrderStatus, Role, SepayTxStatus } from '@schoolcoin/types';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorHandler } from '../../common/http/error-handler';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { reportsRouter } from './reports.routes';

jest.mock('../../prisma', () => ({
  prisma: {
    $transaction: jest.fn((queries: Promise<unknown>[]) => Promise.all(queries)),
    order: { findMany: jest.fn() },
    ledgerTransaction: { findMany: jest.fn() },
    sepayTransaction: { findMany: jest.fn(), count: jest.fn() },
    topUp: { count: jest.fn() },
    wallet: { findMany: jest.fn(), aggregate: jest.fn() },
  },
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

  it('groups completed sales by Vietnamese day, item and category using sale snapshots (US-MGR-05-AC1)', async () => {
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

  it('exports the same daily totals as plain CSV for the admin download (US-MGR-05-AC2)', async () => {
    const response = await request(server)
      .get(`${path}&format=csv`)
      .set('Authorization', as(Role.ACCOUNTANT))
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    expect(response.text).toBe(
      'date,orders,total_credits,total_vnd\n2026-10-01,2,100,100000\n2026-10-02,0,0,0',
    );
  });

  it('rejects unauthenticated, forbidden and reversed-date requests before querying orders (US-MGR-05-AC3)', async () => {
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

  it('counts each posted top-up once, grouping credited amounts by method and Vietnam day (US-ACC-06-AC1)', async () => {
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

  it('exports both payment methods and their daily total as plain CSV (US-ACC-06-AC1)', async () => {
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

describe('outstanding balance report (FR-RPT-03)', () => {
  const findWallets = prisma.wallet.findMany as jest.Mock;
  const path = '/api/v1/admin/reports/balances';

  beforeEach(() => {
    findWallets.mockReset();
    findWallets.mockResolvedValue([
      { balanceCredits: 80, student: { id: 's1', fullName: 'Mai', className: '7B' } },
      { balanceCredits: 25, student: { id: 's2', fullName: 'Nam', className: '6A, "Anh"' } },
      { balanceCredits: 0, student: { id: 's3', fullName: 'Anh', className: '6A, "Anh"' } },
    ]);
  });

  it('reports the current total, class totals and ranked student wallets including zero balances (US-ACC-06-AC2)', async () => {
    const response = await request(server)
      .get(path)
      .set('Authorization', as(Role.ACCOUNTANT))
      .expect(200);
    expect(findWallets).toHaveBeenCalledWith({
      where: { kind: WalletKind.STUDENT },
      orderBy: [{ balanceCredits: 'desc' }, { studentId: 'asc' }],
      select: {
        balanceCredits: true,
        student: { select: { id: true, fullName: true, className: true } },
      },
    });
    expect(response.body).toEqual({
      totalOutstandingCredits: 105,
      walletCount: 3,
      byClass: [
        { className: '6A, "Anh"', totalCredits: 25, students: 2 },
        { className: '7B', totalCredits: 80, students: 1 },
      ],
      top: [
        { studentId: 's1', fullName: 'Mai', className: '7B', balanceCredits: 80 },
        { studentId: 's2', fullName: 'Nam', className: '6A, "Anh"', balanceCredits: 25 },
        { studentId: 's3', fullName: 'Anh', className: '6A, "Anh"', balanceCredits: 0 },
      ],
    });
  });

  it('limits the leaderboard to 10 while counting all wallets in the totals', async () => {
    findWallets.mockResolvedValueOnce(
      Array.from({ length: 11 }, (_, index) => ({
        balanceCredits: 11 - index,
        student: { id: `s${index}`, fullName: `Student ${index}`, className: '6A' },
      })),
    );
    const { body } = await request(server)
      .get(path)
      .set('Authorization', as(Role.ADMIN))
      .expect(200);
    expect(body).toMatchObject({
      totalOutstandingCredits: 66,
      walletCount: 11,
      byClass: [{ className: '6A', totalCredits: 66, students: 11 }],
    });
    expect(
      body.top.map(({ balanceCredits }: { balanceCredits: number }) => balanceCredits),
    ).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  });

  it('exports the current class balances with quoted CSV fields when Admin passes dates', async () => {
    const response = await request(server)
      .get(path)
      .query({ from: '2026-10-01', to: '2026-10-02', format: 'csv' })
      .set('Authorization', as(Role.ADMIN))
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    expect(response.text).toBe('class,students,total_credits\n"6A, ""Anh""",2,25\n7B,1,80');
    expect(findWallets).toHaveBeenCalledWith(
      expect.objectContaining({ where: { kind: WalletKind.STUDENT } }),
    );
  });

  it('rejects unauthorized reports and unsupported formats before reading wallet data', async () => {
    await request(server).get(path).expect(401);
    await request(server)
      .get(path)
      .query({ format: 'csv' })
      .set('Authorization', as(Role.CAFE_MANAGER))
      .expect(403);
    await request(server)
      .get(path)
      .query({ format: 'pdf' })
      .set('Authorization', as(Role.ACCOUNTANT))
      .expect(400);
    expect(findWallets).not.toHaveBeenCalled();
  });
});

describe('SePay reconciliation report (FR-RPT-04)', () => {
  const findTransfers = prisma.sepayTransaction.findMany as jest.Mock;
  const path = '/api/v1/admin/reports/reconciliation';
  const range = { from: '2026-10-01', to: '2026-10-02' };

  beforeEach(() => {
    findTransfers.mockReset();
    findTransfers.mockResolvedValue([
      {
        id: 100n,
        transactionDate: new Date('2026-09-30T17:00:00Z'),
        transferAmountVnd: 100250,
        status: SepayTxStatus.MATCHED,
        creditedCredits: 100,
        remainderVnd: 250,
      },
      {
        id: 101n,
        transactionDate: new Date('2026-10-01T14:00:00Z'),
        transferAmountVnd: 50750,
        status: SepayTxStatus.RESOLVED,
        creditedCredits: 50,
        remainderVnd: 750,
      },
      {
        id: 9007199254740993n,
        transactionDate: new Date('2026-10-01T15:00:00Z'),
        transferAmountVnd: 40000,
        status: SepayTxStatus.UNMATCHED,
        content: ' =1+1',
      },
      {
        id: 103n,
        transactionDate: new Date('2026-10-01T17:00:00Z'),
        transferAmountVnd: 30000,
        status: SepayTxStatus.IGNORED,
        resolutionNote: 'Sai mã, "trùng"',
      },
      {
        id: 104n,
        transactionDate: new Date('2026-10-02T16:59:59Z'),
        transferAmountVnd: 1500,
        status: SepayTxStatus.IGNORED,
        resolutionNote: null,
      },
    ]);
  });

  it('reconciles incoming transfers by bank date and preserves unmatched and ignored details (US-ACC-06-AC3)', async () => {
    const { body } = await request(server)
      .get(path)
      .query(range)
      .set('Authorization', as(Role.ACCOUNTANT))
      .expect(200);
    expect(findTransfers).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          transferType: 'in',
          transactionDate: {
            gte: new Date('2026-09-30T17:00:00Z'),
            lt: new Date('2026-10-02T17:00:00Z'),
          },
        },
      }),
    );
    expect(body).toEqual({
      ...range,
      receivedVnd: 222500,
      creditedCredits: 150,
      remainderVnd: 1000,
      matchedCount: 2,
      unmatchedCount: 1,
      ignoredCount: 2,
      unmatched: [
        {
          id: '9007199254740993',
          transactionDate: '2026-10-01T15:00:00.000Z',
          amountVnd: 40000,
          content: ' =1+1',
        },
      ],
      ignored: [
        {
          id: '103',
          transactionDate: '2026-10-01T17:00:00.000Z',
          amountVnd: 30000,
          reason: 'Sai mã, "trùng"',
        },
        {
          id: '104',
          transactionDate: '2026-10-02T16:59:59.000Z',
          amountVnd: 1500,
          reason: null,
        },
      ],
    });
  });

  it('exports unresolved and ignored rows with spreadsheet-safe transfer text', async () => {
    const response = await request(server)
      .get(path)
      .query({ ...range, format: 'csv' })
      .set('Authorization', as(Role.ADMIN))
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    expect(response.text.split('\n')).toEqual([
      'id,date,amount_vnd,status,content',
      "9007199254740993,2026-10-01T15:00:00.000Z,40000,UNMATCHED,' =1+1",
      '103,2026-10-01T17:00:00.000Z,30000,IGNORED,"Sai mã, ""trùng"""',
      '104,2026-10-02T16:59:59.000Z,1500,IGNORED,',
    ]);
  });

  it('rejects reversed dates and protects the transfer data with finance report permissions', async () => {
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
    expect(findTransfers).not.toHaveBeenCalled();
  });
});

describe('admin dashboard (FR-RPT-05)', () => {
  const path = '/api/v1/admin/reports/dashboard';
  const orders = prisma.order.findMany as jest.Mock;
  const topUps = prisma.ledgerTransaction.findMany as jest.Mock;
  const unmatched = prisma.sepayTransaction.count as jest.Mock;
  const review = prisma.topUp.count as jest.Mock;
  const balances = prisma.wallet.aggregate as jest.Mock;
  const transaction = prisma.$transaction as jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-10-02T17:30:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout'],
    });
    for (const query of [orders, topUps, unmatched, review, balances]) query.mockReset();
    transaction.mockClear();
  });

  afterEach(() => jest.useRealTimers());

  it('returns today’s totals, the seven-day series and recent orders from one snapshot (US-ACC-06-AC4)', async () => {
    orders
      .mockResolvedValueOnce([
        { createdAt: new Date('2026-09-26T17:00:00Z'), totalCredits: 10 },
        { createdAt: new Date('2026-10-02T16:59:59Z'), totalCredits: 60 },
        { createdAt: new Date('2026-10-02T17:00:00Z'), totalCredits: 25 },
        { createdAt: new Date('2026-10-02T17:10:00Z'), totalCredits: 40 },
      ])
      .mockResolvedValueOnce([
        {
          id: 'order-1',
          studentId: 'student-1',
          student: { fullName: 'Mai', className: '6A' },
          cardId: 'card-1',
          cashierId: 'cashier-1',
          cashier: { fullName: 'Lan' },
          totalCredits: 35,
          status: OrderStatus.VOIDED,
          pinVerified: false,
          idempotencyKey: 'order-key',
          voidedAt: new Date('2026-10-02T17:09:00Z'),
          voidedById: 'cashier-1',
          voidReason: 'Nhập nhầm',
          createdAt: new Date('2026-10-02T17:05:00Z'),
          items: [
            {
              id: 'line-1',
              orderId: 'order-1',
              menuItemId: 'noodles',
              nameSnapshot: 'Mì xào',
              unitPriceCredits: 35,
              quantity: 1,
            },
          ],
        },
      ]);
    topUps.mockResolvedValue([
      { createdAt: new Date('2026-10-02T16:59:59Z'), amountCredits: 20 },
      { createdAt: new Date('2026-10-02T17:00:00Z'), amountCredits: 45 },
    ]);
    unmatched.mockResolvedValue(2);
    review.mockResolvedValue(3);
    balances.mockResolvedValue({ _sum: { balanceCredits: 205 } });

    const { body } = await request(server)
      .get(path)
      .set('Authorization', as(Role.CAFE_MANAGER))
      .expect(200);
    const dates = {
      gte: new Date('2026-09-26T17:00:00Z'),
      lt: new Date('2026-10-03T17:00:00Z'),
    };
    expect(orders).toHaveBeenNthCalledWith(1, {
      where: { status: OrderStatus.COMPLETED, createdAt: dates },
      select: { createdAt: true, totalCredits: true },
    });
    expect(orders).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 8 }),
    );
    expect(topUps).toHaveBeenCalledWith({
      where: { type: { in: [LedgerType.TOPUP_SEPAY, LedgerType.TOPUP_CASH] }, createdAt: dates },
      select: { createdAt: true, amountCredits: true },
    });
    expect(unmatched).toHaveBeenCalledWith({
      where: { transferType: 'in', status: SepayTxStatus.UNMATCHED },
    });
    expect(review).toHaveBeenCalledWith({ where: { needsReview: true } });
    expect(balances).toHaveBeenCalledWith({
      where: { kind: WalletKind.STUDENT },
      _sum: { balanceCredits: true },
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledWith(expect.any(Array), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });

    const days = [
      '2026-09-27',
      '2026-09-28',
      '2026-09-29',
      '2026-09-30',
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
    ];
    const series = (amounts: number[]) =>
      days.map((date, index) => ({ date, totalCredits: amounts[index] }));
    expect(body).toMatchObject({
      todaySalesCredits: 65,
      todayOrderCount: 2,
      todayTopUpsCredits: 45,
      todayTopUpCount: 1,
      unmatchedPayments: 2,
      topUpsToReview: 3,
      outstandingCredits: 205,
      salesLast7Days: series([10, 0, 0, 0, 0, 60, 65]),
      topUpsLast7Days: series([0, 0, 0, 0, 0, 20, 45]),
      recentOrders: [
        {
          id: 'order-1',
          studentName: 'Mai',
          className: '6A',
          cashierName: 'Lan',
          status: OrderStatus.VOIDED,
          createdAt: '2026-10-02T17:05:00.000Z',
          voidedAt: '2026-10-02T17:09:00.000Z',
          items: [{ nameSnapshot: 'Mì xào', unitPriceCredits: 35, quantity: 1 }],
        },
      ],
    });
  });

  it('fills inactive days and empty totals with zero', async () => {
    orders.mockResolvedValue([]);
    topUps.mockResolvedValue([]);
    unmatched.mockResolvedValue(0);
    review.mockResolvedValue(0);
    balances.mockResolvedValue({ _sum: { balanceCredits: null } });
    const { body } = await request(server)
      .get(path)
      .set('Authorization', as(Role.ADMIN))
      .expect(200);
    expect(body).toMatchObject({
      todaySalesCredits: 0,
      todayOrderCount: 0,
      todayTopUpsCredits: 0,
      todayTopUpCount: 0,
      unmatchedPayments: 0,
      topUpsToReview: 0,
      outstandingCredits: 0,
      recentOrders: [],
    });
    expect(
      body.salesLast7Days.map(({ totalCredits }: { totalCredits: number }) => totalCredits),
    ).toEqual(Array(7).fill(0));
    expect(body.topUpsLast7Days).toEqual(body.salesLast7Days);
  });

  it('protects the dashboard with the shared sales report permissions', async () => {
    await request(server).get(path).expect(401);
    await request(server).get(path).set('Authorization', as(Role.CASHIER)).expect(403);
    expect(transaction).not.toHaveBeenCalled();
  });
});
