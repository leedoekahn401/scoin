import type { Notification as PrismaNotification, Prisma, PrismaClient } from '@prisma/client';
import {
  NotificationType,
  type CreditRequest,
  type Notification,
  type NotificationType as NotificationTypeUnion,
} from '@schoolcoin/types';
import { notFound } from '../../common/errors/http-errors';
import { creditsToVnd } from '../../common/utils/money';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { emailPrefsSchema } from '../auth/dto/update-me.dto';
import { mailService, type MailService } from './mail.service';
import { renderEmailTemplate } from './template';

const MAX_LIST_ITEMS = 50;
const partialEmailPrefs = emailPrefsSchema.partial();

type CreditRequestRow = Prisma.CreditRequestGetPayload<{
  include: { student: { select: { fullName: true } } };
}>;

interface ParentEmailTarget {
  email: string | null;
  emailPrefs: Prisma.JsonValue;
}

export interface NotificationListResult {
  items: Notification[];
  unreadCount: number;
}

export interface TopUpPaidAlertInput {
  studentId: string;
  amountCredits: number;
  balanceAfter?: number;
  topUpId?: string;
  detailText?: string;
}

export interface CardLockedAlertInput {
  studentId: string;
  cardId: string;
  reasonText?: string;
}

function toNotification(row: PrismaNotification): Notification {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type as NotificationTypeUnion,
    title: row.title,
    body: row.body,
    data: (row.data as Record<string, unknown> | null) ?? null,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** BE-4 — in-app notifications and email alerts. */
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly mail: MailService,
  ) {}

  /** FR-NOT-01: recent notifications for the signed-in parent plus total unread count. */
  async list(userId: string): Promise<NotificationListResult> {
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: MAX_LIST_ITEMS,
      }),
      this.prisma.notification.count({
        where: { userId, readAt: null },
      }),
    ]);

    return { items: rows.map(toNotification), unreadCount };
  }

  /** FR-NOT-01: mark a single notification owned by `userId` as read. */
  async markRead(userId: string, id: string, now: Date = new Date()): Promise<void> {
    const existing = await this.prisma.notification.findUnique({
      where: { id },
      select: { userId: true, readAt: true },
    });
    if (!existing || existing.userId !== userId) {
      throw notFound('Notification');
    }
    if (!existing.readAt) {
      await this.prisma.notification.update({
        where: { id },
        data: { readAt: now },
      });
    }
  }

  /** FR-NOT-01: mark all unread notifications of `userId` as read. */
  async markAllRead(userId: string, now: Date = new Date()): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: now },
    });
  }

  /**
   * FR-REQ-01, FR-NOT-03: in-app notice for each linked parent, written inside the request
   * transaction.
   */
  async newRequest(db: Prisma.TransactionClient, parentIds: string[], request: CreditRequestRow) {
    await db.notification.createMany({
      data: parentIds.map((userId) => ({
        userId,
        type: NotificationType.NEW_REQUEST,
        title: 'Yêu cầu nạp xu mới',
        body: `${request.student.fullName} xin ${request.amountCredits} xu.`,
        data: { requestId: request.id, studentId: request.studentId },
      })),
    });
  }

  /**
   * FR-REQ-01, FR-NOT-03: email each linked parent unless they turned NEW_REQUEST off.
   * Best effort after commit: a mail outage must not undo the request or the in-app notice.
   */
  async emailNewRequest(request: CreditRequest): Promise<void> {
    const links = await this.prisma.parentStudent.findMany({
      where: { studentId: request.studentId },
      select: { parent: { select: { email: true, emailPrefs: true } } },
    });
    const html = renderEmailTemplate('new-request', {
      studentName: request.studentName,
      amountCredits: request.amountCredits,
      noteText: request.note ? `“${request.note}”` : 'Không có lời nhắn kèm theo.',
      actionUrl: `${config.appUrls.parent}/requests`,
    });

    await this.emailParents(
      links.map(({ parent }) => parent),
      NotificationType.NEW_REQUEST,
      `${request.studentName} xin nạp xu`,
      html,
    );
  }

  /** FR-NOT-02: for a balance raised by a top-up or a void. Never alerts: only a purchase may. */
  async rearmLowBalance(studentId: string, balance: number): Promise<void> {
    await this.prisma.student.updateMany({
      where: { id: studentId, lowBalanceThreshold: { lte: balance } },
      data: { lowBalanceAlerted: false },
    });
  }

  /**
   * FR-NOT-02, FR-NOT-03: alert linked parents once (in-app + email) when the balance
   * drops below the student's threshold, and re-arm once it returns to or above the threshold.
   */
  async checkLowBalance(studentId: string, balance: number, balanceBefore: number): Promise<void> {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: {
        fullName: true,
        lowBalanceThreshold: true,
        lowBalanceAlerted: true,
        parents: {
          select: {
            parentId: true,
            parent: { select: { email: true, emailPrefs: true } },
          },
        },
      },
    });
    if (!student || student.lowBalanceThreshold === null) return;
    const below = balance < student.lowBalanceThreshold;
    if (below === student.lowBalanceAlerted) return;
    // Already below before this purchase, so it did not cross the threshold.
    if (below && balanceBefore < student.lowBalanceThreshold) return;

    // Atomic conditional update so concurrent calls send at most one alert.
    const { count } = await this.prisma.student.updateMany({
      where: {
        id: studentId,
        lowBalanceThreshold: student.lowBalanceThreshold,
        lowBalanceAlerted: !below,
      },
      data: { lowBalanceAlerted: below },
    });
    if (count === 0 || !below || student.parents.length === 0) return;

    await this.prisma.notification.createMany({
      data: student.parents.map(({ parentId }) => ({
        userId: parentId,
        type: NotificationType.LOW_BALANCE,
        title: 'Số dư sắp hết',
        body: `${student.fullName} còn ${balance} xu.`,
        data: { studentId, balance, threshold: student.lowBalanceThreshold },
      })),
    });

    const html = renderEmailTemplate('low-balance', {
      studentName: student.fullName,
      balanceCredits: balance,
      thresholdCredits: student.lowBalanceThreshold,
      actionUrl: `${config.appUrls.parent}/children/${studentId}`,
    });

    await this.emailParents(
      student.parents.map(({ parent }) => parent),
      NotificationType.LOW_BALANCE,
      `Cảnh báo số dư thấp: ${student.fullName} còn ${balance} xu`,
      html,
    );
  }

  /** FR-NOT-03: notify linked parents (in-app + email) when a top-up is credited. */
  async topUpPaid(input: TopUpPaidAlertInput): Promise<void> {
    if (input.balanceAfter !== undefined) {
      await this.rearmLowBalance(input.studentId, input.balanceAfter);
    }

    const student = await this.prisma.student.findUnique({
      where: { id: input.studentId },
      select: {
        fullName: true,
        parents: {
          select: {
            parentId: true,
            parent: { select: { email: true, emailPrefs: true } },
          },
        },
      },
    });
    if (!student || student.parents.length === 0) return;

    const detail = input.detailText ?? 'Khoản nạp xu đã được cộng vào ví của con.';
    await this.prisma.notification.createMany({
      data: student.parents.map(({ parentId }) => ({
        userId: parentId,
        type: NotificationType.TOPUP_PAID,
        title: `Đã nạp ${input.amountCredits} xu cho ${student.fullName}`,
        body: detail,
        data: {
          studentId: input.studentId,
          amountCredits: input.amountCredits,
          ...(input.topUpId && { topUpId: input.topUpId }),
        },
      })),
    });

    const html = renderEmailTemplate('topup-paid', {
      studentName: student.fullName,
      amountCredits: input.amountCredits,
      amountVnd: creditsToVnd(input.amountCredits).toLocaleString('vi-VN'),
      detailText: detail,
      actionUrl: `${config.appUrls.parent}/children/${input.studentId}`,
    });

    await this.emailParents(
      student.parents.map(({ parent }) => parent),
      NotificationType.TOPUP_PAID,
      `Đã nạp ${input.amountCredits} xu cho ${student.fullName}`,
      html,
    );
  }

  /** FR-NOT-03: notify linked parents (in-app + email) when a student's card is locked. */
  async cardLocked(input: CardLockedAlertInput): Promise<void> {
    const student = await this.prisma.student.findUnique({
      where: { id: input.studentId },
      select: {
        fullName: true,
        parents: {
          select: {
            parentId: true,
            parent: { select: { email: true, emailPrefs: true } },
          },
        },
      },
    });
    if (!student || student.parents.length === 0) return;

    const reason = input.reasonText ?? 'Thẻ học sinh đã được khóa để đảm bảo an toàn.';
    await this.prisma.notification.createMany({
      data: student.parents.map(({ parentId }) => ({
        userId: parentId,
        type: NotificationType.CARD_LOCKED,
        title: `Thẻ của ${student.fullName} đã bị khóa`,
        body: reason,
        data: { studentId: input.studentId, cardId: input.cardId },
      })),
    });

    const html = renderEmailTemplate('card-locked', {
      studentName: student.fullName,
      reasonText: reason,
      actionUrl: `${config.appUrls.parent}/children/${input.studentId}`,
    });

    await this.emailParents(
      student.parents.map(({ parent }) => parent),
      NotificationType.CARD_LOCKED,
      `Thẻ của ${student.fullName} đã bị khóa`,
      html,
    );
  }

  /** FR-NOT-04: every parent email goes through here; skips a parent who turned this type off. */
  private async emailParents(
    parents: ParentEmailTarget[],
    type: NotificationTypeUnion,
    subject: string,
    html: string,
  ): Promise<void> {
    await Promise.all(
      parents.map(async (parent) => {
        if (!parent.email) return;
        if (partialEmailPrefs.safeParse(parent.emailPrefs).data?.[type] === false) return;
        try {
          await this.mail.send(parent.email, subject, html);
        } catch {
          console.error(`[notifications] Could not send ${type} email`);
        }
      }),
    );
  }
}

export const notificationsService = new NotificationsService(prisma, mailService);
