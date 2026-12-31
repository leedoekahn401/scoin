import { Prisma, WalletKind, type PrismaClient } from '@prisma/client';
import {
  addDays,
  LedgerType,
  OrderStatus,
  SepayTxStatus,
  type BalancesReport,
  type DashboardReport,
  type ReconciliationReport,
  type ReportRangeQuery,
  type SalesReport,
  type TopUpReport,
} from '@schoolcoin/types';
import { dateRange, type DateRangeParams } from '../../common/http/query';
import { creditsToVnd } from '../../common/utils/money';
import { vnToday } from '../../common/utils/vn-day';
import { prisma } from '../../prisma';
import { orderInclude, toOrder } from '../pos/order-view';

const topUpTypes = [LedgerType.TOPUP_SEPAY, LedgerType.TOPUP_CASH];

function reportDay(date?: Date): string {
  return vnToday(date).toISOString().slice(0, 10);
}

function reportRange(query: DateRangeParams): ReportRangeQuery {
  const to = query.to ?? reportDay();
  return { from: query.from ?? addDays(to, -29), to };
}

function* reportDays({ from, to }: ReportRangeQuery): Generator<string> {
  for (let date = from; date < to; date = addDays(date, 1)) yield date;
  yield to;
}

function dailyActivity<T extends { createdAt: Date }>(
  range: ReportRangeQuery,
  rows: T[],
  credits: (row: T) => number,
) {
  const byDay = new Map<string, { totalCredits: number; count: number }>();
  for (const row of rows) {
    const date = reportDay(row.createdAt);
    const day = byDay.get(date) ?? { totalCredits: 0, count: 0 };
    day.totalCredits += credits(row);
    day.count += 1;
    byDay.set(date, day);
  }
  return {
    today: byDay.get(range.to) ?? { totalCredits: 0, count: 0 },
    series: Array.from(reportDays(range), (date) => ({
      date,
      totalCredits: byDay.get(date)?.totalCredits ?? 0,
    })),
  };
}

export class ReportsService {
  constructor(private readonly prisma: PrismaClient) {}

  /** FR-RPT-01 */
  async sales(query: DateRangeParams): Promise<SalesReport> {
    const range = reportRange(query);
    const orders = await this.prisma.order.findMany({
      where: { createdAt: dateRange(range) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        createdAt: true,
        status: true,
        totalCredits: true,
        items: {
          select: {
            menuItemId: true,
            nameSnapshot: true,
            quantity: true,
            unitPriceCredits: true,
            menuItem: { select: { category: { select: { id: true, name: true } } } },
          },
        },
      },
    });

    const byDay = new Map<string, SalesReport['byDay'][number]>();
    const byItem = new Map<string, SalesReport['byItem'][number]>();
    const byCategory = new Map<string, SalesReport['byCategory'][number]>();
    let totalCredits = 0;
    let orderCount = 0;
    for (const order of orders) {
      if (order.status !== OrderStatus.COMPLETED) continue;

      totalCredits += order.totalCredits;
      orderCount += 1;
      const date = reportDay(order.createdAt);
      const day = byDay.get(date) ?? { date, totalCredits: 0, orderCount: 0 };
      day.totalCredits += order.totalCredits;
      day.orderCount += 1;
      byDay.set(date, day);

      for (const line of order.items) {
        const lineCredits = line.quantity * line.unitPriceCredits;
        const item = byItem.get(line.menuItemId) ?? {
          menuItemId: line.menuItemId,
          name: line.nameSnapshot,
          quantity: 0,
          totalCredits: 0,
        };
        item.quantity += line.quantity;
        item.totalCredits += lineCredits;
        byItem.set(item.menuItemId, item);

        const { id, name } = line.menuItem.category;
        const category = byCategory.get(id) ?? { categoryId: id, name, totalCredits: 0 };
        category.totalCredits += lineCredits;
        byCategory.set(id, category);
      }
    }

    return {
      ...range,
      totalCredits,
      orderCount,
      voidedCount: orders.length - orderCount,
      byDay: Array.from(
        reportDays(range),
        (date) => byDay.get(date) ?? { date, totalCredits: 0, orderCount: 0 },
      ),
      byItem: [...byItem.values()].sort((a, b) => b.totalCredits - a.totalCredits),
      byCategory: [...byCategory.values()].sort((a, b) => b.totalCredits - a.totalCredits),
    };
  }

  /** FR-RPT-02 */
  async topUps(query: DateRangeParams): Promise<TopUpReport> {
    const range = reportRange(query);
    // Each ledger transaction carries the posted amount once, independently of its two wallet entries.
    const postings = await this.prisma.ledgerTransaction.findMany({
      where: {
        type: { in: topUpTypes },
        createdAt: dateRange(range),
      },
      select: { type: true, amountCredits: true, createdAt: true },
    });

    const sepay = { method: 'SEPAY' as const, totalCredits: 0, count: 0 };
    const cash = { method: 'CASH' as const, totalCredits: 0, count: 0 };
    const byDay = new Map<string, TopUpReport['byDay'][number]>();
    for (const posting of postings) {
      const date = reportDay(posting.createdAt);
      const day = byDay.get(date) ?? { date, sepayCredits: 0, cashCredits: 0 };
      const isSepay = posting.type === LedgerType.TOPUP_SEPAY;
      const method = isSepay ? sepay : cash;
      method.totalCredits += posting.amountCredits;
      method.count += 1;
      day[isSepay ? 'sepayCredits' : 'cashCredits'] += posting.amountCredits;
      byDay.set(date, day);
    }

    return {
      ...range,
      totalCredits: sepay.totalCredits + cash.totalCredits,
      byMethod: [sepay, cash],
      byDay: Array.from(
        reportDays(range),
        (date) => byDay.get(date) ?? { date, sepayCredits: 0, cashCredits: 0 },
      ),
    };
  }

  /** FR-RPT-03 */
  async balances(): Promise<BalancesReport> {
    const wallets = await this.prisma.wallet.findMany({
      where: { kind: WalletKind.STUDENT },
      orderBy: [{ balanceCredits: 'desc' }, { studentId: 'asc' }],
      select: {
        balanceCredits: true,
        student: { select: { id: true, fullName: true, className: true } },
      },
    });

    const byClass = new Map<string, BalancesReport['byClass'][number]>();
    const top: BalancesReport['top'] = [];
    let totalOutstandingCredits = 0;
    let walletCount = 0;
    for (const { balanceCredits, student } of wallets) {
      if (!student) continue;

      const { id: studentId, fullName, className } = student;
      const row = byClass.get(className) ?? { className, totalCredits: 0, students: 0 };
      row.totalCredits += balanceCredits;
      row.students += 1;
      byClass.set(className, row);
      totalOutstandingCredits += balanceCredits;
      walletCount += 1;

      if (top.length < 10) top.push({ studentId, fullName, className, balanceCredits });
    }

    return {
      totalOutstandingCredits,
      walletCount,
      byClass: [...byClass.values()].sort((a, b) => a.className.localeCompare(b.className)),
      top,
    };
  }

  /** FR-RPT-04 */
  async reconciliation(query: DateRangeParams): Promise<ReconciliationReport> {
    const range = reportRange(query);
    const transfers = await this.prisma.sepayTransaction.findMany({
      where: { transferType: 'in', transactionDate: dateRange(range) },
      orderBy: [{ transactionDate: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        transactionDate: true,
        transferAmountVnd: true,
        status: true,
        creditedCredits: true,
        remainderVnd: true,
        content: true,
        resolutionNote: true,
      },
    });

    const unmatched: ReconciliationReport['unmatched'] = [];
    const ignored: ReconciliationReport['ignored'] = [];
    let receivedVnd = 0;
    let creditedCredits = 0;
    let remainderVnd = 0;
    let matchedCount = 0;
    for (const transfer of transfers) {
      receivedVnd += transfer.transferAmountVnd;

      if (transfer.status === SepayTxStatus.MATCHED || transfer.status === SepayTxStatus.RESOLVED) {
        creditedCredits += transfer.creditedCredits ?? 0;
        remainderVnd += transfer.remainderVnd ?? 0;
        matchedCount += 1;
        continue;
      }

      const row = {
        id: transfer.id.toString(),
        transactionDate: transfer.transactionDate.toISOString(),
        amountVnd: transfer.transferAmountVnd,
      };
      if (transfer.status === SepayTxStatus.UNMATCHED) {
        unmatched.push({ ...row, content: transfer.content });
      } else if (transfer.status === SepayTxStatus.IGNORED) {
        ignored.push({ ...row, reason: transfer.resolutionNote });
      }
    }

    return {
      ...range,
      receivedVnd,
      creditedCredits,
      remainderVnd,
      matchedCount,
      unmatchedCount: unmatched.length,
      ignoredCount: ignored.length,
      unmatched,
      ignored,
    };
  }

  /** FR-RPT-05 */
  async dashboard(): Promise<DashboardReport> {
    const today = reportDay();
    const range = { from: addDays(today, -6), to: today };
    const createdAt = dateRange(range);
    // A single snapshot keeps counts, balances and recent orders consistent during checkouts.
    const [orders, topUps, unmatchedPayments, topUpsToReview, balances, recentOrders] =
      await this.prisma.$transaction(
        [
          this.prisma.order.findMany({
            where: { status: OrderStatus.COMPLETED, createdAt },
            select: { createdAt: true, totalCredits: true },
          }),
          this.prisma.ledgerTransaction.findMany({
            where: { type: { in: topUpTypes }, createdAt },
            select: { createdAt: true, amountCredits: true },
          }),
          this.prisma.sepayTransaction.count({
            where: { transferType: 'in', status: SepayTxStatus.UNMATCHED },
          }),
          this.prisma.topUp.count({ where: { needsReview: true } }),
          this.prisma.wallet.aggregate({
            where: { kind: WalletKind.STUDENT },
            _sum: { balanceCredits: true },
          }),
          this.prisma.order.findMany({
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            take: 8,
            include: orderInclude,
          }),
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );

    const sales = dailyActivity(range, orders, (order) => order.totalCredits);
    const topUpActivity = dailyActivity(range, topUps, (topUp) => topUp.amountCredits);
    return {
      todaySalesCredits: sales.today.totalCredits,
      todayOrderCount: sales.today.count,
      todayTopUpsCredits: topUpActivity.today.totalCredits,
      todayTopUpCount: topUpActivity.today.count,
      unmatchedPayments,
      topUpsToReview,
      outstandingCredits: balances._sum.balanceCredits ?? 0,
      salesLast7Days: sales.series,
      topUpsLast7Days: topUpActivity.series,
      recentOrders: recentOrders.map(toOrder),
    };
  }
}

function toCsv(rows: (string | number)[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const text = String(cell);
          return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        })
        .join(','),
    )
    .join('\n');
}

/** FR-RPT-01 */
export function salesCsv(days: SalesReport['byDay']): string {
  return toCsv([
    ['date', 'orders', 'total_credits', 'total_vnd'],
    ...days.map(({ date, orderCount, totalCredits }) => [
      date,
      orderCount,
      totalCredits,
      creditsToVnd(totalCredits),
    ]),
  ]);
}

/** FR-RPT-02 */
export function topUpsCsv(days: TopUpReport['byDay']): string {
  return toCsv([
    ['date', 'sepay_credits', 'cash_credits', 'total_credits'],
    ...days.map(({ date, sepayCredits, cashCredits }) => [
      date,
      sepayCredits,
      cashCredits,
      sepayCredits + cashCredits,
    ]),
  ]);
}

export function balancesCsv(classes: BalancesReport['byClass']): string {
  return toCsv([
    ['class', 'students', 'total_credits'],
    ...classes.map(({ className, students, totalCredits }) => [className, students, totalCredits]),
  ]);
}

function csvLiteral(text: string): string {
  // Transfer descriptions and notes are text, even when a spreadsheet could parse a formula.
  return /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(text) ? `'${text}` : text;
}

export function reconciliationCsv({ unmatched, ignored }: ReconciliationReport): string {
  return toCsv([
    ['id', 'date', 'amount_vnd', 'status', 'content'],
    ...unmatched.map(({ id, transactionDate, amountVnd, content }) => [
      id,
      transactionDate,
      amountVnd,
      SepayTxStatus.UNMATCHED,
      csvLiteral(content),
    ]),
    ...ignored.map(({ id, transactionDate, amountVnd, reason }) => [
      id,
      transactionDate,
      amountVnd,
      SepayTxStatus.IGNORED,
      csvLiteral(reason ?? ''),
    ]),
  ]);
}

export const reportsService = new ReportsService(prisma);
