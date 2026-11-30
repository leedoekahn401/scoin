import { CardStatus, type PrismaClient } from '@prisma/client';
import { notFound, ruleViolation } from '../../common/errors/http-errors';

/** Card scanned at the POS or kiosk: 404 if unknown, CARD_INACTIVE unless card and student are active. */
export async function findActiveCard(prisma: PrismaClient, code: string) {
  const card = await prisma.card.findUnique({ where: { code }, include: { student: true } });
  if (!card) throw notFound('Card');
  if (card.status !== CardStatus.ACTIVE || !card.student.active) {
    throw ruleViolation('CARD_INACTIVE', 'This card cannot be used');
  }
  return { card, student: card.student };
}
