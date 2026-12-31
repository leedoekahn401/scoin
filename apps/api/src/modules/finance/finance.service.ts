import { randomUUID } from 'node:crypto';
import { LedgerType, WalletKind, type Prisma, type PrismaClient } from '@prisma/client';
import {
  RefundMethod,
  type Adjustment,
  type CreateAdjustmentDto,
  type CreateRefundDto,
  type Refund,
} from '@schoolcoin/types';
import { ensureFound } from '../../common/errors/http-errors';
import { prisma } from '../../prisma';
import { walletService, type WalletService } from '../wallet/wallet.service';

/** shortcut: newest refunds/adjustments only, no paging; switch to Paginated once lists grow. */
const REFUND_LIST_LIMIT = 100;

/** An adjustment has no table of its own: it is the ADJUSTMENT ledger transaction itself. */
const adjustmentInclude = {
  actor: { select: { fullName: true } },
  entries: {
    where: { wallet: { kind: WalletKind.STUDENT } },
    select: {
      amountCredits: true,
      wallet: { select: { student: { select: { id: true, fullName: true } } } },
    },
  },
} satisfies Prisma.LedgerTransactionInclude;

type AdjustmentRow = Prisma.LedgerTransactionGetPayload<{ include: typeof adjustmentInclude }>;

const refundInclude = {
  student: { select: { fullName: true } },
  createdBy: { select: { fullName: true } },
} satisfies Prisma.RefundInclude;

type RefundRow = Prisma.RefundGetPayload<{ include: typeof refundInclude }>;

/** BE-1 — refunds (FR-RFD-01) and adjustments (FR-RFD-02, BR-10). */
export class FinanceService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly wallets: WalletService,
  ) {}

  /**
   * FR-RFD-01: debits some or all of a balance (REFUND, never below 0: REFUND_EXCEEDS_BALANCE).
   * The payout happens outside the system: cash leaves the office, a bank transfer leaves the bank.
   * Deactivated students can be refunded too: BR-14 asks for it before deactivation.
   */
  async refund(actorId: string, dto: CreateRefundDto): Promise<Refund> {
    ensureFound(
      await this.prisma.student.findUnique({ where: { id: dto.studentId }, select: { id: true } }),
      'Student',
    );
    const note = dto.note || null;

    const refund = await this.prisma.$transaction(async (tx) => {
      const row = await tx.refund.create({
        data: {
          studentId: dto.studentId,
          amountCredits: dto.amountCredits,
          method: dto.method,
          note,
          createdById: actorId,
        },
        include: refundInclude,
      });
      await this.wallets.debit(tx, {
        studentId: dto.studentId,
        amountCredits: dto.amountCredits,
        type: LedgerType.REFUND,
        refType: 'REFUND',
        refId: row.id,
        actorId,
        ...(note && { note }),
        counterparty: dto.method === RefundMethod.BANK_TRANSFER ? 'BANK' : 'CASH_OFFICE',
      });
      return row;
    });
    return toRefund(refund);
  }

  /** FR-RFD-01: the latest refunds, newest first. */
  async listRefunds(): Promise<Refund[]> {
    const rows = await this.prisma.refund.findMany({
      orderBy: { createdAt: 'desc' },
      take: REFUND_LIST_LIMIT,
      include: refundInclude,
    });
    return rows.map(toRefund);
  }

  /**
   * FR-RFD-02, FR-WAL-04, FR-NOT-02, BR-10: a signed correction after the same-day void window has
   * passed. Positive credits the student from the ADJUSTMENT wallet, negative debits back to it (never
   * below 0: ADJUSTMENT_NEGATIVE_BALANCE). Deactivated students can be adjusted, as they can be
   * refunded.
   */
  async adjust(actorId: string, dto: CreateAdjustmentDto): Promise<Adjustment> {
    ensureFound(
      await this.prisma.student.findUnique({ where: { id: dto.studentId }, select: { id: true } }),
      'Student',
    );
    const refId = randomUUID();
    const { transactionId } = await this.prisma.$transaction(async (tx) => {
      const movement = {
        studentId: dto.studentId,
        amountCredits: Math.abs(dto.amountCredits),
        type: LedgerType.ADJUSTMENT,
        refType: 'ADJUSTMENT' as const,
        refId,
        actorId,
        note: dto.reason,
      };
      const moved =
        dto.amountCredits > 0
          ? await this.wallets.credit(tx, movement)
          : await this.wallets.debit(tx, movement);
      // FR-NOT-02: re-arm only. checkLowBalance() could also send an alert, and only a purchase may.
      await tx.student.updateMany({
        where: { id: dto.studentId, lowBalanceThreshold: { lte: moved.balanceAfter } },
        data: { lowBalanceAlerted: false },
      });
      return moved;
    });
    return toAdjustment(
      await this.prisma.ledgerTransaction.findUniqueOrThrow({
        where: { id: transactionId },
        include: adjustmentInclude,
      }),
    );
  }

  /** FR-RFD-02: the latest adjustments, newest first. */
  async listAdjustments(): Promise<Adjustment[]> {
    const rows = await this.prisma.ledgerTransaction.findMany({
      where: { type: LedgerType.ADJUSTMENT },
      orderBy: { createdAt: 'desc' },
      take: REFUND_LIST_LIMIT,
      include: adjustmentInclude,
    });
    return rows.map(toAdjustment);
  }
}

function toAdjustment(row: AdjustmentRow): Adjustment {
  const [leg] = row.entries; // exactly one leg is on a student wallet
  const student = leg?.wallet.student;
  return {
    id: row.refId,
    studentId: student?.id ?? '',
    studentName: student?.fullName ?? '',
    amountCredits: leg?.amountCredits ?? 0,
    reason: row.note ?? '',
    createdById: row.actorId ?? '',
    createdByName: row.actor?.fullName ?? '',
    createdAt: row.createdAt.toISOString(),
  };
}

function toRefund(row: RefundRow): Refund {
  return {
    id: row.id,
    studentId: row.studentId,
    studentName: row.student.fullName,
    amountCredits: row.amountCredits,
    method:
      row.method === RefundMethod.BANK_TRANSFER ? RefundMethod.BANK_TRANSFER : RefundMethod.CASH,
    note: row.note,
    createdById: row.createdById,
    createdByName: row.createdBy.fullName,
    createdAt: row.createdAt.toISOString(),
  };
}

export const financeService = new FinanceService(prisma, walletService);
