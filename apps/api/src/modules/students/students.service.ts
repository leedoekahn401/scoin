import { CardStatus, RequestStatus, type PrismaClient } from '@prisma/client';
import type { ChildSummary } from '@schoolcoin/types';
import { ensureFound } from '../../common/errors/http-errors';
import { prisma } from '../../prisma';
import { walletService, type WalletService } from '../wallet/wallet.service';

export class StudentsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly wallets: WalletService,
  ) {}

  /** FR-FAM-04: parents can only see students linked to their account. */
  async listChildren(parentId: string, now: Date = new Date()): Promise<ChildSummary[]> {
    const links = await this.prisma.parentStudent.findMany({
      where: { parentId },
      orderBy: [{ linkedAt: 'asc' }, { studentId: 'asc' }],
      select: {
        student: {
          select: {
            id: true,
            fullName: true,
            className: true,
            photoUrl: true,
            dailyLimitCredits: true,
            lowBalanceThreshold: true,
            wallet: { select: { id: true, balanceCredits: true } },
            cards: {
              where: { status: { not: CardStatus.REPLACED } },
              orderBy: [{ status: 'asc' }, { issuedAt: 'desc' }, { id: 'desc' }],
              take: 1,
              select: { status: true },
            },
            _count: { select: { requests: { where: { status: RequestStatus.PENDING } } } },
          },
        },
      },
    });

    return Promise.all(
      links.map(async ({ student }) => {
        const wallet = ensureFound(student.wallet, 'Wallet');
        return {
          studentId: student.id,
          fullName: student.fullName,
          className: student.className,
          photoUrl: student.photoUrl,
          balanceCredits: wallet.balanceCredits,
          spentTodayCredits: await this.wallets.todaySpent(this.prisma, wallet.id, now),
          dailyLimitCredits: student.dailyLimitCredits,
          lowBalanceThreshold: student.lowBalanceThreshold,
          cardStatus: student.cards[0]?.status ?? null,
          pendingRequests: student._count.requests,
        };
      }),
    );
  }
}

export const studentsService = new StudentsService(prisma, walletService);
