import { LedgerType, TopUpStatus, type Prisma, type PrismaClient } from '@prisma/client';
import type {
  CashTopUpDto,
  CashTopUpReceipt,
  CreateTopUpDto,
  TopUp,
  TopUpCheckout,
  TopUpEvent,
  TopUpReviewItem,
} from '@schoolcoin/types';
import {
  ensureFound,
  forbidden,
  isUniqueViolation,
  ruleViolation,
} from '../../common/errors/http-errors';
import { Audited } from '../../common/http/audited';
import { paymentCode } from '../../common/utils/codes';
import { creditsToVnd } from '../../common/utils/money';
import { prisma } from '../../prisma';
import {
  notificationsService,
  type NotificationsService,
} from '../notifications/notifications.service';
import { paymentProvider } from '../payments/payments.service';
import type { PaymentProvider } from '../payments/payment-provider';
import { settingsService, type SettingsService } from '../settings/settings.service';
import { walletService, type WalletService } from '../wallet/wallet.service';

/** FR-TOP-10: how many recent top-ups the parent app shows. */
const RECENT_LIMIT = 30;

const withStudent = { student: { select: { fullName: true } } } satisfies Prisma.TopUpInclude;
type TopUpRow = Prisma.TopUpGetPayload<{ include: typeof withStudent }>;

/** BE-1 — parent top-ups, cash top-ups, review list. */
export class TopupsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly payments: PaymentProvider,
    private readonly wallets: WalletService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * FR-TOP-01, FR-TOP-02, FR-TOP-09: a PENDING top-up with a unique payment code; limits and expiry
   * are settings (FR-ADM-05).
   */
  async create(parentId: string, dto: CreateTopUpDto): Promise<TopUpCheckout> {
    const {
      topUpMinCredits: min,
      topUpMaxCredits: max,
      topUpExpiryMinutes,
    } = await this.settings.getPublic();
    if (dto.amountCredits < min || dto.amountCredits > max) {
      throw ruleViolation('TOPUP_AMOUNT_OUT_OF_RANGE', `Top-ups are ${min}–${max} credits`, {
        min,
        max,
      });
    }
    await this.assertLinked(parentId, dto.studentId);
    if (dto.creditRequestId) {
      ensureFound(
        await this.prisma.creditRequest.findFirst({
          where: { id: dto.creditRequestId, studentId: dto.studentId },
        }),
        'Credit request',
      );
    }

    const expiresAt = new Date(Date.now() + topUpExpiryMinutes * 60_000);
    // Payment codes are random; retry the rare collision with an existing one.
    for (let attempt = 0; ; attempt++) {
      try {
        const topUp = await this.prisma.topUp.create({
          data: {
            studentId: dto.studentId,
            parentId,
            amountCredits: dto.amountCredits,
            amountVnd: creditsToVnd(dto.amountCredits),
            paymentCode: paymentCode(),
            expiresAt,
            creditRequestId: dto.creditRequestId ?? null,
          },
          include: withStudent,
        });
        return this.toCheckout(topUp);
      } catch (err) {
        if (!isUniqueViolation(err, 'paymentCode') || attempt >= 4) throw err;
      }
    }
  }

  /** FR-TOP-02, FR-TOP-05: a top-up of one of the parent's children, with its payment instructions. */
  async get(parentId: string, id: string): Promise<TopUpCheckout> {
    const topUp = ensureFound(
      await this.prisma.topUp.findUnique({ where: { id }, include: withStudent }),
      'Top-up',
    );
    await this.assertLinked(parentId, topUp.studentId);
    return this.toCheckout(topUp);
  }

  /** FR-TOP-10, FR-FAM-04: the latest top-ups for any of the parent's linked children, newest first. */
  async recent(parentId: string): Promise<TopUp[]> {
    const rows = await this.prisma.topUp.findMany({
      where: { student: { parents: { some: { parentId } } } },
      orderBy: { createdAt: 'desc' },
      take: RECENT_LIMIT,
      include: withStudent,
    });
    return rows.map(toTopUp);
  }

  /** FR-TOP-05: the SSE event of a top-up already PAID or EXPIRED; null while it can still change. */
  async finalEvent(id: string): Promise<TopUpEvent | null> {
    const topUp = await this.prisma.topUp.findUnique({
      where: { id },
      select: { status: true, amountCredits: true, sepay: { select: { creditedCredits: true } } },
    });
    if (topUp?.status === TopUpStatus.PAID) {
      const creditedCredits = topUp.sepay?.creditedCredits ?? topUp.amountCredits;
      return { type: 'PAID', topUpId: id, creditedCredits, balanceAfter: null };
    }
    if (topUp?.status === TopUpStatus.EXPIRED) return { type: 'EXPIRED', topUpId: id };
    return null;
  }

  /**
   * FR-TOP-08: an accountant takes cash at the office and credits it straight to the wallet
   * (TOPUP_CASH, CASH_OFFICE → student). The receipt number is the ledger posting's reference.
   */
  async cash(actorId: string, dto: CashTopUpDto): Promise<CashTopUpReceipt> {
    const student = ensureFound(
      await this.prisma.student.findUnique({
        where: { id: dto.studentId },
        select: { fullName: true, active: true },
      }),
      'Student',
    );
    if (!student.active) throw ruleViolation('WALLET_INACTIVE', 'Student is deactivated');
    const actor = await this.prisma.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { fullName: true },
    });
    const note = dto.note || null;

    // Receipt numbers are random; a collision hits the ledger's unique reference, so retry.
    for (let attempt = 0; ; attempt++) {
      const receiptNumber = `PT${paymentCode().slice(2)}`;
      try {
        const { balanceAfter } = await this.prisma.$transaction((tx) =>
          this.wallets.credit(tx, {
            studentId: dto.studentId,
            amountCredits: dto.amountCredits,
            type: LedgerType.TOPUP_CASH,
            refType: 'TOP_UP',
            refId: receiptNumber,
            actorId,
            ...(note && { note }),
          }),
        );
        await this.notifyCash(dto.studentId, dto.amountCredits, balanceAfter);
        return {
          receiptNumber,
          studentId: dto.studentId,
          studentName: student.fullName,
          amountCredits: dto.amountCredits,
          balanceAfter,
          note,
          createdByName: actor.fullName,
          createdAt: new Date().toISOString(),
        };
      } catch (err) {
        if (!isUniqueViolation(err) || attempt >= 4) throw err;
      }
    }
  }

  private async notifyCash(studentId: string, amountCredits: number, balanceAfter: number) {
    try {
      await this.notifications.topUpPaid({
        studentId,
        amountCredits,
        balanceAfter,
        detailText: 'Nạp tiền mặt tại văn phòng nhà trường.',
      });
    } catch (err) {
      // The credits are committed; a failed alert must not turn the receipt into an error.
      console.error('[topups] cash top-up notification failed', err);
    }
  }

  /** FR-TOP-11, UC-04: only a PENDING top-up can be cancelled; a transfer for it then stays unmatched. */
  async cancel(parentId: string, id: string): Promise<TopUp> {
    const topUp = ensureFound(await this.prisma.topUp.findUnique({ where: { id } }), 'Top-up');
    await this.assertLinked(parentId, topUp.studentId);

    // Conditional update: a payment landing at the same moment wins.
    const { count } = await this.prisma.topUp.updateMany({
      where: { id, status: TopUpStatus.PENDING },
      data: { status: TopUpStatus.CANCELLED },
    });
    if (count === 0) throw ruleViolation('TOPUP_NOT_PENDING', 'Top-up is not pending');
    return toTopUp(
      await this.prisma.topUp.findUniqueOrThrow({ where: { id }, include: withStudent }),
    );
  }

  /** BR-06: paid top-ups whose transfer differed from the requested amount, newest first. */
  async review(): Promise<TopUpReviewItem[]> {
    const rows = await this.prisma.topUp.findMany({
      where: { needsReview: true },
      orderBy: { createdAt: 'desc' },
      include: {
        ...withStudent,
        sepay: { select: { transferAmountVnd: true, remainderVnd: true } },
      },
    });
    return rows.map((row) => ({
      ...toTopUp(row),
      transferAmountVnd: row.sepay?.transferAmountVnd ?? null,
      remainderVnd: row.sepay?.remainderVnd ?? null,
    }));
  }

  /** BR-06: the accountant has checked the mismatch; the top-up leaves the review list. */
  async markReviewed(id: string): Promise<Audited<TopUp>> {
    const current = ensureFound(
      await this.prisma.topUp.findUnique({ where: { id }, include: withStudent }),
      'Top-up',
    );
    const updated = await this.prisma.topUp.update({
      where: { id },
      data: { needsReview: false },
      include: withStudent,
    });
    return new Audited(toTopUp(updated), toTopUp(current));
  }

  /** FR-FAM-04 */
  private async assertLinked(parentId: string, studentId: string) {
    const link = await this.prisma.parentStudent.findUnique({
      where: { parentId_studentId: { parentId, studentId } },
    });
    if (!link) throw forbidden('Not your child');
  }

  private toCheckout(topUp: TopUpRow): TopUpCheckout {
    return { ...toTopUp(topUp), ...this.payments.checkout(topUp) };
  }
}

function toTopUp(topUp: TopUpRow): TopUp {
  return {
    id: topUp.id,
    studentId: topUp.studentId,
    studentName: topUp.student.fullName,
    parentId: topUp.parentId,
    amountCredits: topUp.amountCredits,
    amountVnd: topUp.amountVnd,
    paymentCode: topUp.paymentCode,
    status: topUp.status,
    expiresAt: topUp.expiresAt.toISOString(),
    paidAt: topUp.paidAt?.toISOString() ?? null,
    needsReview: topUp.needsReview,
    creditRequestId: topUp.creditRequestId,
    createdAt: topUp.createdAt.toISOString(),
  };
}

export const topupsService = new TopupsService(
  prisma,
  paymentProvider,
  walletService,
  settingsService,
  notificationsService,
);
