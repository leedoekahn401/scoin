import { CardStatus, RequestStatus, type Prisma, type PrismaClient } from '@prisma/client';
import type { ChildDetail, ChildSummary } from '@schoolcoin/types';
import { ensureFound, forbidden } from '../../common/errors/http-errors';
import { prisma } from '../../prisma';
import { walletService, type WalletService } from '../wallet/wallet.service';

const childSummarySelect = {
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
    select: { id: true, status: true, issuedAt: true },
  },
  _count: { select: { requests: { where: { status: RequestStatus.PENDING } } } },
} satisfies Prisma.StudentSelect;

type ChildSummaryRow = Prisma.StudentGetPayload<{ select: typeof childSummarySelect }>;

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
      select: { student: { select: childSummarySelect } },
    });

    return Promise.all(links.map(({ student }) => this.toChildSummary(student, now)));
  }

  /** FR-FAM-04: find the child through this parent's link. */
  async getChild(
    parentId: string,
    studentId: string,
    now: Date = new Date(),
  ): Promise<ChildDetail> {
    const link = await this.prisma.parentStudent.findUnique({
      where: { parentId_studentId: { parentId, studentId } },
      select: {
        student: {
          select: {
            ...childSummarySelect,
            studentCode: true,
            parents: {
              where: { parentId: { not: parentId } },
              orderBy: [{ linkedAt: 'asc' }, { parentId: 'asc' }],
              select: { parent: { select: { id: true, fullName: true } } },
            },
          },
        },
      },
    });
    if (!link) throw forbidden('Not your child');

    const { student } = link;
    const summary = await this.toChildSummary(student, now);
    const { dailyLimitCredits, spentTodayCredits } = summary;
    const [card] = student.cards;

    return {
      ...summary,
      studentCode: student.studentCode,
      remainingTodayCredits:
        dailyLimitCredits === null ? null : Math.max(0, dailyLimitCredits - spentTodayCredits),
      card: card ? { ...card, issuedAt: card.issuedAt.toISOString() } : null,
      coParents: student.parents.map(({ parent }) => parent),
    };
  }

  private async toChildSummary(student: ChildSummaryRow, now: Date): Promise<ChildSummary> {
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
  }
}

export const studentsService = new StudentsService(prisma, walletService);
