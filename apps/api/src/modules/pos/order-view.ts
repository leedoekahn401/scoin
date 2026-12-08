import type { Prisma } from '@prisma/client';
import type { Order } from '@schoolcoin/types';

export const orderInclude = {
  student: { select: { fullName: true, className: true } },
  cashier: { select: { fullName: true } },
  items: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function toOrder(row: OrderRow): Order {
  return {
    id: row.id,
    studentId: row.studentId,
    studentName: row.student.fullName,
    className: row.student.className,
    cardId: row.cardId,
    cashierId: row.cashierId,
    cashierName: row.cashier.fullName,
    totalCredits: row.totalCredits,
    status: row.status,
    pinVerified: row.pinVerified,
    idempotencyKey: row.idempotencyKey,
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidedById: row.voidedById,
    voidReason: row.voidReason,
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((i) => ({
      id: i.id,
      orderId: i.orderId,
      menuItemId: i.menuItemId,
      nameSnapshot: i.nameSnapshot,
      unitPriceCredits: i.unitPriceCredits,
      quantity: i.quantity,
    })),
  };
}
