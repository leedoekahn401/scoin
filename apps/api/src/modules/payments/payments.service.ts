import { LedgerType, Prisma, SepayTxStatus, TopUpStatus, type PrismaClient } from '@prisma/client';
import {
  PAYMENT_CODE_PATTERN,
  type AssignPaymentDto,
  type IgnorePaymentDto,
  type Paginated,
  type SepayTransaction,
} from '@schoolcoin/types';
import { badRequest, conflict, ensureFound, notFound } from '../../common/errors/http-errors';
import { Audited } from '../../common/http/audited';
import { dateRange, paginate } from '../../common/http/query';
import { creditsToVnd, vndToCredits } from '../../common/utils/money';
import { prisma } from '../../prisma';
import {
  notificationsService,
  type NotificationsService,
} from '../notifications/notifications.service';
import type { ListSepayTransactionsQuery } from '../sepay/dto/list-sepay-transactions.dto';
import { walletService, type WalletService } from '../wallet/wallet.service';
import { mockPaymentProvider } from './mock-payment.provider';
import { emitTopUpEvent } from './payment-events';
import type { IncomingTransfer, PaymentProvider } from './payment-provider';

/** The active payment add-in. Mock until SePay is wired (ADR 0007). */
export const paymentProvider: PaymentProvider = mockPaymentProvider;

const transferInclude = {
  topUp: { select: { studentId: true, student: { select: { fullName: true } } } },
  student: { select: { fullName: true } },
  resolvedBy: { select: { fullName: true } },
} satisfies Prisma.SepayTransactionInclude;

type TransferRow = Prisma.SepayTransactionGetPayload<{ include: typeof transferInclude }>;

interface LockedTopUp {
  id: string;
  studentId: string;
  amountVnd: number;
  status: TopUpStatus;
  creditRequestId: string | null;
}

interface Settled {
  topUpId: string;
  studentId: string;
  credits: number;
  balanceAfter: number | null;
}

/** SePay transaction ids are integers, not uuids: a malformed one is a 400, not a Prisma 500. */
function transferId(raw: string): bigint {
  if (!/^\d{1,19}$/.test(raw)) throw badRequest('Invalid id', { field: 'id' });
  return BigInt(raw);
}

/** FR-TOP-04: payment code in the transfer content, e.g. "CHUYEN TIEN SC12345678". */
function findPaymentCode(text: string): string | null {
  const code = text.toUpperCase().match(/SC\d{8}/)?.[0];
  return code && PAYMENT_CODE_PATTERN.test(code) ? code : null;
}

/** BE-1 — incoming transfers from any payment provider: dedup, match the code, credit the wallet. */
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly wallets: WalletService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * FR-TOP-03, FR-TOP-04, FR-TOP-06, FR-TOP-09, FR-TOP-11: records a transfer once (NFR-REL-03). If
   * its payment code matches a PENDING or EXPIRED top-up (BR-08: a late payment is still credited),
   * credits ⌊VND / 1,000⌋ to the student through the ledger and marks the top-up PAID, flagged for
   * review when the amount differs (BR-06). Anything else, a CANCELLED top-up too, stays UNMATCHED
   * for an accountant.
   */
  async receiveTransfer(transfer: IncomingTransfer): Promise<SepayTransaction> {
    let settled: Settled | null = null;
    try {
      settled = await this.prisma.$transaction(async (tx): Promise<Settled | null> => {
        const seen = await tx.sepayTransaction.findUnique({
          where: { id: transfer.id },
          select: { id: true },
        });
        if (seen) return null;

        if (transfer.direction === 'out') {
          await tx.sepayTransaction.create({
            data: {
              ...this.transferRow(transfer, null),
              transferType: 'out',
              status: SepayTxStatus.IGNORED,
              resolutionNote: 'Outgoing transfer',
            },
          });
          return null;
        }

        const code = findPaymentCode(`${transfer.code ?? ''} ${transfer.content}`);
        // Lock the top-up so two transfers with the same code cannot both pay it.
        const [topUp] = code
          ? await tx.$queryRaw<LockedTopUp[]>`
              SELECT id, "studentId", "amountVnd", status, "creditRequestId"
              FROM top_ups WHERE "paymentCode" = ${code} FOR UPDATE`
          : [];
        const settles =
          topUp?.status === TopUpStatus.PENDING || topUp?.status === TopUpStatus.EXPIRED;
        const credits = vndToCredits(transfer.amountVnd);

        await tx.sepayTransaction.create({
          data: {
            ...this.transferRow(transfer, code),
            transferType: 'in',
            status: settles ? SepayTxStatus.MATCHED : SepayTxStatus.UNMATCHED,
            ...(settles && {
              topUpId: topUp.id,
              creditedCredits: credits,
              remainderVnd: transfer.amountVnd - creditsToVnd(credits),
            }),
          },
        });
        if (!settles) return null;

        let balanceAfter: number | null = null;
        if (credits > 0) {
          ({ balanceAfter } = await this.wallets.credit(tx, {
            studentId: topUp.studentId,
            amountCredits: credits,
            type: LedgerType.TOPUP_SEPAY,
            refType: 'TOP_UP',
            refId: topUp.id,
            note: transfer.content,
          }));
        }
        await tx.topUp.update({
          where: { id: topUp.id },
          data: {
            status: TopUpStatus.PAID,
            paidAt: new Date(),
            needsReview: transfer.amountVnd !== topUp.amountVnd,
          },
        });
        if (topUp.creditRequestId) {
          await tx.creditRequest.update({
            where: { id: topUp.creditRequestId },
            data: { status: 'PAID' },
          });
        }
        return { topUpId: topUp.id, studentId: topUp.studentId, credits, balanceAfter };
      });
    } catch (err) {
      // The same transfer arrived twice at once; the other request recorded it.
      const duplicate = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
      if (!duplicate) throw err;
    }

    if (settled) await this.announcePaid(settled);

    const row = await this.prisma.sepayTransaction.findUniqueOrThrow({
      where: { id: transfer.id },
      include: transferInclude,
    });
    return toTransfer(row);
  }

  /** FR-TOP-06: incoming transfers, newest first; accountants filter on UNMATCHED. */
  async list(query: ListSepayTransactionsQuery): Promise<Paginated<SepayTransaction>> {
    const where = {
      transferType: 'in',
      status: query.status,
      transactionDate: dateRange(query),
    } satisfies Prisma.SepayTransactionWhereInput;
    return paginate(
      query,
      async (page) =>
        (
          await this.prisma.sepayTransaction.findMany({
            where,
            orderBy: { transactionDate: 'desc' },
            include: transferInclude,
            ...page,
          })
        ).map(toTransfer),
      () => this.prisma.sepayTransaction.count({ where }),
    );
  }

  /**
   * FR-TOP-07: an accountant credits an UNMATCHED transfer to a student (⌊VND / 1,000⌋ credits,
   * TOPUP_SEPAY, BANK → student) and marks it RESOLVED. The row is locked, so it is resolved once.
   */
  async assign(
    actorId: string,
    rawId: string,
    dto: AssignPaymentDto,
  ): Promise<Audited<SepayTransaction>> {
    const id = transferId(rawId);
    ensureFound(
      await this.prisma.student.findUnique({ where: { id: dto.studentId }, select: { id: true } }),
      'Student',
    );
    const note = dto.note || null;

    const settled = await this.prisma.$transaction(async (tx) => {
      const { transferAmountVnd } = await this.lockUnmatched(tx, id);
      const credits = vndToCredits(transferAmountVnd);
      let balanceAfter: number | null = null;
      if (credits > 0) {
        ({ balanceAfter } = await this.wallets.credit(tx, {
          studentId: dto.studentId,
          amountCredits: credits,
          type: LedgerType.TOPUP_SEPAY,
          refType: 'SEPAY_TX',
          refId: String(id),
          actorId,
          note: note ?? 'Unmatched transfer assigned',
        }));
      }
      await tx.sepayTransaction.update({
        where: { id },
        data: {
          status: SepayTxStatus.RESOLVED,
          studentId: dto.studentId,
          creditedCredits: credits,
          remainderVnd: transferAmountVnd - creditsToVnd(credits),
          resolvedById: actorId,
          resolvedAt: new Date(),
          resolutionNote: note,
        },
      });
      return { studentId: dto.studentId, credits, balanceAfter };
    });

    await this.notifyPaid(settled, 'Kế toán đã ghi nhận khoản chuyển khoản của bạn.');
    return this.resolved(id);
  }

  /** FR-TOP-07: an accountant sets an UNMATCHED transfer aside with a reason; no wallet changes. */
  async ignore(
    actorId: string,
    rawId: string,
    dto: IgnorePaymentDto,
  ): Promise<Audited<SepayTransaction>> {
    const id = transferId(rawId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockUnmatched(tx, id);
      await tx.sepayTransaction.update({
        where: { id },
        data: {
          status: SepayTxStatus.IGNORED,
          resolvedById: actorId,
          resolvedAt: new Date(),
          resolutionNote: dto.reason,
        },
      });
    });
    return this.resolved(id);
  }

  private async lockUnmatched(tx: Prisma.TransactionClient, id: bigint) {
    const [row] = await tx.$queryRaw<{ status: SepayTxStatus; transferAmountVnd: number }[]>`
      SELECT status, "transferAmountVnd" FROM sepay_transactions
      WHERE id = ${id} AND "transferType" = 'in' FOR UPDATE`;
    if (!row) throw notFound('Payment');
    if (row.status !== SepayTxStatus.UNMATCHED) {
      throw conflict('PAYMENT_ALREADY_RESOLVED', 'Payment is already resolved', {
        status: row.status,
      });
    }
    return row;
  }

  /** The resolved transfer; lockUnmatched() guarantees it was UNMATCHED before. */
  private async resolved(id: bigint): Promise<Audited<SepayTransaction>> {
    const after = toTransfer(
      await this.prisma.sepayTransaction.findUniqueOrThrow({
        where: { id },
        include: transferInclude,
      }),
    );
    return new Audited(after, {
      ...after,
      status: SepayTxStatus.UNMATCHED,
      creditedCredits: null,
      remainderVnd: null,
      resolvedById: null,
      resolvedByName: null,
      resolvedAt: null,
      resolutionNote: null,
      studentId: null,
      studentName: null,
    });
  }

  /** FR-TOP-05, FR-NOT-03: after the commit, tell the open SSE streams and the parents. */
  private async announcePaid(settled: Settled) {
    emitTopUpEvent({
      type: 'PAID',
      topUpId: settled.topUpId,
      creditedCredits: settled.credits,
      balanceAfter: settled.balanceAfter,
    });
    await this.notifyPaid(settled);
  }

  private async notifyPaid(
    { topUpId, studentId, credits, balanceAfter }: Omit<Settled, 'topUpId'> & { topUpId?: string },
    detailText?: string,
  ) {
    try {
      await this.notifications.topUpPaid({
        studentId,
        amountCredits: credits,
        ...(topUpId && { topUpId }),
        ...(balanceAfter !== null && { balanceAfter }),
        ...(detailText && { detailText }),
      });
    } catch (err) {
      // The credits are committed; a failed alert must not fail the request that moved them.
      console.error('[payments] top-up paid notification failed', err);
    }
  }

  private transferRow(transfer: IncomingTransfer, code: string | null) {
    return {
      id: transfer.id,
      gateway: transfer.gateway,
      transactionDate: transfer.receivedAt,
      accountNumber: transfer.accountNumber,
      code,
      content: transfer.content,
      transferAmountVnd: transfer.amountVnd,
      referenceCode: transfer.referenceCode ?? null,
      rawPayload: transfer.rawPayload,
    };
  }
}

function toTransfer(row: TransferRow): SepayTransaction {
  const raw = row.rawPayload as { description?: unknown } | null;
  return {
    id: String(row.id),
    gateway: row.gateway,
    transactionDate: row.transactionDate.toISOString(),
    accountNumber: row.accountNumber,
    code: row.code,
    content: row.content,
    description: typeof raw?.description === 'string' ? raw.description : '',
    transferType: row.transferType === 'out' ? 'out' : 'in',
    transferAmountVnd: row.transferAmountVnd,
    referenceCode: row.referenceCode,
    status: row.status,
    topUpId: row.topUpId,
    creditedCredits: row.creditedCredits,
    remainderVnd: row.remainderVnd,
    resolvedById: row.resolvedById,
    resolvedByName: row.resolvedBy?.fullName ?? null,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolutionNote: row.resolutionNote,
    studentId: row.topUp?.studentId ?? row.studentId,
    studentName: row.topUp?.student.fullName ?? row.student?.fullName ?? null,
  };
}

export const paymentsService = new PaymentsService(prisma, walletService, notificationsService);
