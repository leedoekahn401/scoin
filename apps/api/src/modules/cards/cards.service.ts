import { CardStatus, type Card as PrismaCard, type PrismaClient } from '@prisma/client';
import type { Card, ChildDetail, PrintableCard } from '@schoolcoin/types';
import { badRequest, ensureFound, forbidden } from '../../common/errors/http-errors';
import { Audited } from '../../common/http/audited';
import { cardCode } from '../../common/utils/codes';
import { z } from '../../common/zod';
import { prisma } from '../../prisma';
import {
  notificationsService,
  type NotificationsService,
} from '../notifications/notifications.service';
import { studentsService, type StudentsService } from '../students/students.service';
import { walletService, type WalletService } from '../wallet/wallet.service';

const guidSchema = z.guid();
const MAX_PRINT_BATCH = 200;

function toCard(card: PrismaCard): Card {
  return {
    id: card.id,
    studentId: card.studentId,
    code: card.code,
    status: card.status,
    issuedAt: card.issuedAt.toISOString(),
    issuedById: card.issuedById,
  };
}

/** BE-4 — FR-ADM-02. BE-3 — FR-CTL-04. */
export class CardsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly notifications: NotificationsService,
    private readonly students: StudentsService,
    private readonly wallets: WalletService,
  ) {}

  /** FR-CTL-04, FR-FAM-04: only a linked parent may lock the child's current card. */
  async lockByParent(parentId: string, studentId: string): Promise<ChildDetail> {
    const { child, lockedCard } = await this.prisma.$transaction(async (tx) => {
      const link = await tx.parentStudent.findUnique({
        where: { parentId_studentId: { parentId, studentId } },
        select: { studentId: true },
      });
      if (!link) throw forbidden('Not your child');

      // Use the same wallet lock as POS so the charge sees any lock committed before it.
      await this.wallets.lockWallet(tx, studentId);
      const [lockedCard] = await tx.card.updateManyAndReturn({
        where: { studentId, status: CardStatus.ACTIVE },
        data: { status: CardStatus.LOCKED },
        select: { id: true },
      });
      const child = await this.students.getChild(parentId, studentId, undefined, tx);
      return { child, lockedCard };
    });

    if (lockedCard) {
      await this.notifications
        .cardLocked({
          studentId,
          cardId: lockedCard.id,
          reasonText: 'Phụ huynh đã khóa thẻ. Liên hệ văn phòng để được cấp thẻ mới.',
        })
        .catch((err: unknown) => console.error('Card lock notification failed', err));
    }

    return child;
  }

  /**
   * FR-ADM-02, FR-CTL-04: issues a new ACTIVE card; any previous non-REPLACED card becomes REPLACED
   * (BR-12).
   */
  async issue(studentId: string, issuedById: string): Promise<Card> {
    ensureFound(
      await this.prisma.student.findUnique({ where: { id: studentId }, select: { id: true } }),
      'Student',
    );

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.card.updateMany({
        where: { studentId, status: { not: CardStatus.REPLACED } },
        data: { status: CardStatus.REPLACED },
      });

      return tx.card.create({
        data: {
          studentId,
          code: cardCode(),
          status: CardStatus.ACTIVE,
          issuedById,
        },
      });
    });

    return toCard(created);
  }

  /** FR-ADM-02: locks an ACTIVE card and notifies linked parents in-app and by email (FR-NOT-03). */
  async lockByAdmin(cardId: string): Promise<Audited<Card>> {
    const existing = ensureFound(
      await this.prisma.card.findUnique({ where: { id: cardId } }),
      'Card',
    );

    if (existing.status !== CardStatus.ACTIVE) {
      return new Audited(toCard(existing), toCard(existing));
    }

    const updated = await this.prisma.card.update({
      where: { id: cardId },
      data: { status: CardStatus.LOCKED },
    });

    await this.notifications.cardLocked({
      studentId: updated.studentId,
      cardId: updated.id,
      reasonText: 'Nhà trường đã khóa thẻ. Thẻ mới sẽ được cấp tại văn phòng.',
    });

    return new Audited(toCard(updated), toCard(existing));
  }

  /** FR-ADM-02: printable card data for the requested students that have an ACTIVE card. */
  async print(rawStudentIds: string): Promise<PrintableCard[]> {
    const ids = Array.from(
      new Set(
        rawStudentIds
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    );
    if (ids.length === 0 || ids.length > MAX_PRINT_BATCH) {
      throw badRequest(`studentIds must contain between 1 and ${MAX_PRINT_BATCH} ids`, {
        count: ids.length,
      });
    }
    for (const id of ids) {
      if (!guidSchema.safeParse(id).success) {
        throw badRequest(`Invalid studentId: ${id}`, { studentId: id });
      }
    }

    const students = await this.prisma.student.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        fullName: true,
        className: true,
        studentCode: true,
        photoUrl: true,
        cards: {
          where: { status: CardStatus.ACTIVE },
          take: 1,
          select: { code: true },
        },
      },
    });

    const byId = new Map(students.map((student) => [student.id, student]));
    const printable: PrintableCard[] = [];
    for (const id of ids) {
      const student = byId.get(id);
      const activeCard = student?.cards[0];
      if (!student || !activeCard) continue;
      printable.push({
        studentId: student.id,
        fullName: student.fullName,
        className: student.className,
        studentCode: student.studentCode,
        photoUrl: student.photoUrl,
        cardCode: activeCard.code,
      });
    }
    return printable;
  }
}

export const cardsService = new CardsService(
  prisma,
  notificationsService,
  studentsService,
  walletService,
);
