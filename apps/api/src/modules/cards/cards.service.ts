import { CardStatus, type Card as PrismaCard, type PrismaClient } from '@prisma/client';
import type { Card, PrintableCard } from '@schoolcoin/types';
import { badRequest, ensureFound } from '../../common/errors/http-errors';
import { cardCode } from '../../common/utils/codes';
import { z } from '../../common/zod';
import { prisma } from '../../prisma';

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

/** BE-4 — FR-ADM-02: issue, lock, replace and print student cards. */
export class CardsService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Issues a new ACTIVE card; any previous non-REPLACED card becomes REPLACED (BR-12). */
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

  /** Locks an ACTIVE card and notifies linked parents in-app (FR-ADM-02, FR-NOT-03). */
  async lockByAdmin(cardId: string): Promise<Card> {
    const existing = ensureFound(
      await this.prisma.card.findUnique({
        where: { id: cardId },
        include: {
          student: {
            select: {
              id: true,
              fullName: true,
              parents: { select: { parentId: true } },
            },
          },
        },
      }),
      'Card',
    );

    if (existing.status !== CardStatus.ACTIVE) {
      return toCard(existing);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const card = await tx.card.update({
        where: { id: cardId },
        data: { status: CardStatus.LOCKED },
      });

      if (existing.student.parents.length > 0) {
        await tx.notification.createMany({
          data: existing.student.parents.map(({ parentId }) => ({
            userId: parentId,
            type: 'CARD_LOCKED',
            title: `Thẻ của ${existing.student.fullName} đã bị khóa`,
            body: 'Nhà trường đã khóa thẻ. Thẻ mới sẽ được cấp tại văn phòng.',
            data: { studentId: existing.student.id, cardId: card.id },
          })),
        });
      }

      return card;
    });

    return toCard(updated);
  }

  /** Returns printable card data for the requested students that have an ACTIVE card. */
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

export const cardsService = new CardsService(prisma);
