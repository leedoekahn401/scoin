import type { Prisma, PrismaClient } from '@prisma/client';
import {
  RULES,
  type CreateKioskDeviceResult,
  type CreditRequest,
  type KioskDevice,
  type KioskMe,
  type KioskSession,
  type KioskSignInDto,
  type LedgerRefType,
  type Transaction,
} from '@schoolcoin/types';
import { ensureFound } from '../../common/errors/http-errors';
import { randomToken, sha256 } from '../../common/utils/codes';
import { startOfVnDay } from '../../common/utils/vn-day';
import { prisma } from '../../prisma';
import { findActiveCard } from '../cards/active-card';
import { verifyStudentPin } from '../students/student-pin';
import { walletService, type WalletService } from '../wallet/wallet.service';

const DAY_MS = 86_400_000;

const requestInclude = {
  student: { select: { fullName: true } },
  decidedBy: { select: { fullName: true } },
  topUp: { select: { id: true } },
} satisfies Prisma.CreditRequestInclude;

type RequestRow = Prisma.CreditRequestGetPayload<{ include: typeof requestInclude }>;

/** Same shape as KioskCardInfo in @schoolcoin/api-client. */
export interface KioskCardInfo {
  fullName: string;
  className: string;
  photoUrl: string | null;
  pinLockedUntil: string | null;
  hasPin: boolean;
}

/** BE-4 — devices (FR-ADM-06), card + PIN sessions and /kiosk/me (FR-KIO-01, 02, 04, 05). */
export class KioskService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly wallets: WalletService,
  ) {}

  async devices(): Promise<KioskDevice[]> {
    const rows = await this.prisma.kioskDevice.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      active: d.active,
      lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
      createdAt: d.createdAt.toISOString(),
    }));
  }

  /** The key is returned once; only its hash is stored. */
  async register(name: string): Promise<CreateKioskDeviceResult> {
    const deviceKey = randomToken();
    const device = await this.prisma.kioskDevice.create({
      data: { name, keyHash: sha256(deviceKey) },
    });
    return { id: device.id, name: device.name, deviceKey };
  }

  /** Revoking also ends the device's open sessions. */
  async revoke(id: string, now: Date = new Date()): Promise<void> {
    ensureFound(await this.prisma.kioskDevice.findUnique({ where: { id } }), 'Kiosk device');
    await this.prisma.$transaction([
      this.prisma.kioskDevice.update({ where: { id }, data: { active: false } }),
      this.prisma.kioskSession.updateMany({
        where: { deviceId: id, endedAt: null },
        data: { endedAt: now },
      }),
    ]);
  }

  /** Greets the student before the PIN pad (docs/frontend/API-NOTES.md). */
  async identify(cardCode: string, now: Date = new Date()): Promise<KioskCardInfo> {
    const { student } = await findActiveCard(this.prisma, cardCode);
    return {
      fullName: student.fullName,
      className: student.className,
      photoUrl: student.photoUrl,
      pinLockedUntil:
        student.pinLockedUntil && student.pinLockedUntil > now
          ? student.pinLockedUntil.toISOString()
          : null,
      hasPin: student.pinHash !== null,
    };
  }

  /** FR-KIO-01: card + PIN → session token, live for 2 minutes after last activity (B7). */
  async signIn(
    deviceId: string,
    dto: KioskSignInDto,
    now: Date = new Date(),
  ): Promise<KioskSession> {
    const { student } = await findActiveCard(this.prisma, dto.cardCode);
    await verifyStudentPin(this.prisma, student.id, dto.pin, now);

    const sessionToken = randomToken();
    const expiresAt = new Date(now.getTime() + RULES.KIOSK_SESSION_MINUTES * 60_000);
    await this.prisma.kioskSession.create({
      data: { deviceId, studentId: student.id, tokenHash: sha256(sessionToken), expiresAt },
    });
    return { sessionToken, expiresAt: expiresAt.toISOString() };
  }

  /** FR-KIO-05: "Done" or the 30-second idle timer on the screen. */
  async signOut(sessionId: string, now: Date = new Date()): Promise<void> {
    await this.prisma.kioskSession.update({ where: { id: sessionId }, data: { endedAt: now } });
  }

  /** FR-KIO-02, FR-KIO-04, NFR-PRV-03. */
  async me(studentId: string, now: Date = new Date()): Promise<KioskMe> {
    const student = await this.prisma.student.findUniqueOrThrow({
      where: { id: studentId },
      include: { wallet: true, _count: { select: { parents: true } } },
    });
    const wallet = ensureFound(student.wallet, 'Wallet');

    const [spentTodayCredits, transactions, requests, requestsSentToday] = await Promise.all([
      this.wallets.todaySpent(this.prisma, wallet.id, now),
      this.recentTransactions(wallet.id),
      this.prisma.creditRequest.findMany({
        where: {
          studentId,
          createdAt: { gte: new Date(now.getTime() - RULES.KIOSK_REQUEST_HISTORY_DAYS * DAY_MS) },
        },
        orderBy: { createdAt: 'desc' },
        include: requestInclude,
      }),
      this.prisma.creditRequest.count({
        where: { studentId, createdAt: { gte: startOfVnDay(now) } },
      }),
    ]);

    return {
      studentId: student.id,
      fullName: student.fullName,
      className: student.className,
      photoUrl: student.photoUrl,
      balanceCredits: wallet.balanceCredits,
      spentTodayCredits,
      dailyLimitCredits: student.dailyLimitCredits,
      transactions,
      requests: requests.map(toCreditRequest),
      requestsSentToday,
      maxRequestsPerDay: RULES.REQUESTS_PER_DAY,
      hasLinkedParent: student._count.parents > 0,
    };
  }

  private async recentTransactions(walletId: string): Promise<Transaction[]> {
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { walletId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RULES.KIOSK_RECENT_TRANSACTIONS,
      include: { transaction: { include: { actor: { select: { fullName: true } } } } },
    });
    const orderIds = entries
      .filter((e) => e.transaction.refType === 'ORDER')
      .map((e) => e.transaction.refId);
    const items = await this.prisma.orderItem.findMany({
      where: { orderId: { in: orderIds } },
      orderBy: { createdAt: 'asc' },
    });

    return entries.map((e) => {
      const tx = e.transaction;
      return {
        id: e.id.toString(),
        walletId: e.walletId,
        type: tx.type,
        amountCredits: e.amountCredits,
        balanceAfter: e.balanceAfter,
        refType: tx.refType as LedgerRefType,
        refId: tx.refId,
        actorId: tx.actorId,
        note: tx.note,
        createdAt: e.createdAt.toISOString(),
        actorName: tx.actor?.fullName ?? (tx.type === 'TOPUP_SEPAY' ? 'SePay' : null),
        ...(tx.refType === 'ORDER' && {
          items: items
            .filter((i) => i.orderId === tx.refId)
            .map((i) => ({
              id: i.id,
              orderId: i.orderId,
              menuItemId: i.menuItemId,
              nameSnapshot: i.nameSnapshot,
              unitPriceCredits: i.unitPriceCredits,
              quantity: i.quantity,
            })),
        }),
      };
    });
  }
}

function toCreditRequest(r: RequestRow): CreditRequest {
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

export const kioskService = new KioskService(prisma, walletService);
