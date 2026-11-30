import type { Prisma, PrismaClient } from '@prisma/client';
import type { CreditRequest } from '@schoolcoin/types';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { emailPrefsSchema } from '../auth/dto/update-me.dto';
import { mailService, type MailService } from './mail.service';

const partialEmailPrefs = emailPrefsSchema.partial();

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type CreditRequestRow = Prisma.CreditRequestGetPayload<{
  include: { student: { select: { fullName: true } } };
}>;

/** BE-4 — in-app + email. */
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly mail: MailService,
  ) {}

  /** FR-REQ-01: in-app notice for each linked parent, written with the request. */
  async newRequest(db: Prisma.TransactionClient, parentIds: string[], request: CreditRequestRow) {
    await db.notification.createMany({
      data: parentIds.map((userId) => ({
        userId,
        type: 'NEW_REQUEST',
        title: 'Yêu cầu nạp xu mới',
        body: `${request.student.fullName} xin ${request.amountCredits} xu.`,
        data: { requestId: request.id, studentId: request.studentId },
      })),
    });
  }

  /**
   * FR-NOT-03, FR-NOT-04: email each linked parent unless they turned NEW_REQUEST off.
   * Best effort after commit: a mail outage must not undo the request or the in-app notice.
   */
  async emailNewRequest(request: CreditRequest): Promise<void> {
    const links = await this.prisma.parentStudent.findMany({
      where: { studentId: request.studentId },
      select: { parent: { select: { email: true, emailPrefs: true } } },
    });
    const name = escapeHtml(request.studentName);
    const note = request.note ? `<p>Lời nhắn: “${escapeHtml(request.note)}”</p>` : '';
    const html = `<p>${name} xin ${request.amountCredits} xu.</p>${note}<p><a href="${config.appUrls.parent}/requests">Xem yêu cầu</a></p>`;
    await Promise.all(
      links.map(async ({ parent }) => {
        if (!parent.email) return;
        if (partialEmailPrefs.safeParse(parent.emailPrefs).data?.NEW_REQUEST === false) return;
        try {
          await this.mail.send(parent.email, `${request.studentName} xin nạp xu`, html);
        } catch {
          console.error('[notifications] Could not send the new request email');
        }
      }),
    );
  }

  /**
   * FR-CTL-02: alert the parents once when the balance drops below the student's threshold;
   * re-arm once it is back at or above it. Call after the movement is committed.
   * shortcut: in-app only, add the email when the email sender lands.
   */
  async checkLowBalance(studentId: string, balance: number): Promise<void> {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: {
        fullName: true,
        lowBalanceThreshold: true,
        lowBalanceAlerted: true,
        parents: { select: { parentId: true } },
      },
    });
    if (!student || student.lowBalanceThreshold === null) return;
    const below = balance < student.lowBalanceThreshold;
    if (below === student.lowBalanceAlerted) return;

    // The conditional update makes two concurrent calls send one alert, not two.
    const { count } = await this.prisma.student.updateMany({
      where: { id: studentId, lowBalanceAlerted: !below },
      data: { lowBalanceAlerted: below },
    });
    if (count === 0 || !below) return;

    await this.prisma.notification.createMany({
      data: student.parents.map(({ parentId }) => ({
        userId: parentId,
        type: 'LOW_BALANCE',
        title: 'Số dư sắp hết',
        body: `${student.fullName} còn ${balance} xu.`,
        data: { studentId, balance, threshold: student.lowBalanceThreshold },
      })),
    });
  }
}

export const notificationsService = new NotificationsService(prisma, mailService);
