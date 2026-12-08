import type { PrismaClient } from '@prisma/client';
import { addDays, OrderStatus, type SalesReport } from '@schoolcoin/types';
import { dateRange, type DateRangeParams } from '../../common/http/query';
import { creditsToVnd } from '../../common/utils/money';
import { vnToday } from '../../common/utils/vn-day';
import { prisma } from '../../prisma';

function salesDay(date?: Date): string {
  return vnToday(date).toISOString().slice(0, 10);
}

export class ReportsService {
  constructor(private readonly prisma: PrismaClient) {}

  async sales(query: DateRangeParams): Promise<SalesReport> {
    const to = query.to ?? salesDay();
    const from = query.from ?? addDays(to, -29);
    const orders = await this.prisma.order.findMany({
      where: { createdAt: dateRange({ from, to }) },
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
      const date = salesDay(order.createdAt);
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

    const days: SalesReport['byDay'] = [];
    for (let date = from; ; date = addDays(date, 1)) {
      days.push(byDay.get(date) ?? { date, totalCredits: 0, orderCount: 0 });
      if (date === to) break;
    }

    return {
      from,
      to,
      totalCredits,
      orderCount,
      voidedCount: orders.length - orderCount,
      byDay: days,
      byItem: [...byItem.values()].sort((a, b) => b.totalCredits - a.totalCredits),
      byCategory: [...byCategory.values()].sort((a, b) => b.totalCredits - a.totalCredits),
    };
  }
}

export function salesCsv(days: SalesReport['byDay']): string {
  return [
    'date,orders,total_credits,total_vnd',
    ...days.map(({ date, orderCount, totalCredits }) =>
      [date, orderCount, totalCredits, creditsToVnd(totalCredits)].join(','),
    ),
  ].join('\n');
}

export const reportsService = new ReportsService(prisma);
