import { CardStatus, type Prisma } from '@prisma/client';
import { notFound, ruleViolation } from '../../common/errors/http-errors';

/**
 * FR-POS-06, FR-KIO-01: card scanned at the POS or kiosk: CARD_NOT_FOUND if unknown, CARD_INACTIVE
 * unless card and student are active.
 */
export async function findActiveCard(db: Prisma.TransactionClient, code: string) {
  const card = await db.card.findUnique({ where: { code }, include: { student: true } });
  if (!card) throw notFound('Card', 'CARD_NOT_FOUND');
  if (card.status !== CardStatus.ACTIVE || !card.student.active) {
    throw ruleViolation('CARD_INACTIVE', 'This card cannot be used');
  }
  return { card, student: card.student };
}
