import type { Prisma } from '@prisma/client';
import type { CreditRequest } from '@schoolcoin/types';

export const requestInclude = {
  student: { select: { fullName: true } },
  decidedBy: { select: { fullName: true } },
  topUp: { select: { id: true } },
} satisfies Prisma.CreditRequestInclude;

type RequestRow = Prisma.CreditRequestGetPayload<{ include: typeof requestInclude }>;

export function toCreditRequest(r: RequestRow): CreditRequest {
  return {
    id: r.id,
    studentId: r.studentId,
    studentName: r.student.fullName,
    amountCredits: r.amountCredits,
    note: r.note,
    status: r.status,
    decidedById: r.decidedById,
    decidedByName: r.decidedBy?.fullName ?? null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    declineReason: r.declineReason,
    expiresAt: r.expiresAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
    topUpId: r.topUp?.id ?? null,
  };
}
