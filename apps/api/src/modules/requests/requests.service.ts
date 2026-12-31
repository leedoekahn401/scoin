import { RequestStatus, type PrismaClient } from '@prisma/client';
import {
  RULES,
  type CreditRequest,
  type DeclineRequestDto,
  type KioskCreateRequestDto,
  type RequestsQuery,
  type TopUpCheckout,
} from '@schoolcoin/types';
import { ensureFound, forbidden, ruleViolation } from '../../common/errors/http-errors';
import { startOfVnDay } from '../../common/utils/vn-day';
import { prisma } from '../../prisma';
import {
  notificationsService,
  type NotificationsService,
} from '../notifications/notifications.service';
import { topupsService, type TopupsService } from '../topups/topups.service';
import { requestInclude, toCreditRequest } from './credit-request';

const DAY_MS = 86_400_000;

/** BE-2 — credit requests (UC-11, UC-06). */
export class RequestsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly topups: TopupsService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * FR-KIO-03, FR-REQ-01, FR-REQ-04, UC-11: a PENDING request for 7 days; every linked parent is
   * notified.
   */
  async create(
    studentId: string,
    dto: KioskCreateRequestDto,
    now: Date = new Date(),
  ): Promise<CreditRequest> {
    const request = await this.prisma.$transaction(async (tx) => {
      // Serialises a student's requests so two taps at once cannot pass the daily limit.
      await tx.$queryRaw`SELECT id FROM students WHERE id = ${studentId} FOR UPDATE`;
      const parents = await tx.parentStudent.findMany({
        where: { studentId },
        select: { parentId: true },
      });
      if (!parents.length) {
        throw ruleViolation('NO_PARENT_LINKED', 'No parent account is linked to this student');
      }
      const sentToday = await tx.creditRequest.count({
        where: { studentId, createdAt: { gte: startOfVnDay(now) } },
      });
      if (sentToday >= RULES.REQUESTS_PER_DAY) {
        throw ruleViolation('REQUEST_LIMIT_REACHED', 'Daily request limit reached (BR-09)', {
          maxPerDay: RULES.REQUESTS_PER_DAY,
        });
      }

      const created = await tx.creditRequest.create({
        data: {
          studentId,
          amountCredits: dto.amountCredits,
          note: dto.note || null,
          expiresAt: new Date(now.getTime() + RULES.REQUEST_EXPIRY_DAYS * DAY_MS),
        },
        include: requestInclude,
      });
      await this.notifications.newRequest(
        tx,
        parents.map((p) => p.parentId),
        created,
      );
      return toCreditRequest(created);
    });
    await this.notifications.emailNewRequest(request);
    return request;
  }

  /** FR-REQ-02, FR-FAM-04: requests of the parent's linked children, newest first. */
  async list(parentId: string, query: RequestsQuery): Promise<CreditRequest[]> {
    const rows = await this.prisma.creditRequest.findMany({
      where: { student: { parents: { some: { parentId } } }, status: query.status },
      orderBy: { createdAt: 'desc' },
      include: requestInclude,
    });
    return rows.map(toCreditRequest);
  }

  /** FR-REQ-02, UC-06: closes the request for the other parent and starts a top-up (UC-04). */
  async approve(
    parentId: string,
    id: string,
    amountCredits?: number,
    now: Date = new Date(),
  ): Promise<TopUpCheckout> {
    const request = await this.open(parentId, id);
    await this.claim(parentId, id, RequestStatus.APPROVED, now);
    try {
      return await this.topups.create(parentId, {
        studentId: request.studentId,
        amountCredits: amountCredits ?? request.amountCredits,
        creditRequestId: id,
      });
    } catch (err) {
      // No top-up was started, so give the request back to both parents.
      await this.prisma.creditRequest.updateMany({
        where: { id, status: RequestStatus.APPROVED, decidedById: parentId },
        data: { status: RequestStatus.PENDING, decidedById: null, decidedAt: null },
      });
      throw err;
    }
  }

  /** FR-REQ-02, UC-06 alternative flow: decline with an optional reason. */
  async decline(
    parentId: string,
    id: string,
    dto: DeclineRequestDto,
    now: Date = new Date(),
  ): Promise<CreditRequest> {
    await this.open(parentId, id);
    await this.claim(parentId, id, RequestStatus.DECLINED, now, dto.reason || null);
    return toCreditRequest(
      await this.prisma.creditRequest.findUniqueOrThrow({ where: { id }, include: requestInclude }),
    );
  }

  /** FR-FAM-04: a parent answers only for a linked child. */
  private async open(parentId: string, id: string) {
    const request = ensureFound(
      await this.prisma.creditRequest.findUnique({
        where: { id },
        include: { student: { select: { parents: { where: { parentId } } } } },
      }),
      'Credit request',
    );
    if (!request.student.parents.length) throw forbidden('Not your child');
    return request;
  }

  /**
   * FR-REQ-03, FR-REQ-04: the conditional update lets exactly one parent answer, even at the same
   * moment, and nobody once the request has expired.
   */
  private async claim(
    parentId: string,
    id: string,
    status: RequestStatus,
    now: Date,
    declineReason: string | null = null,
  ) {
    const { count } = await this.prisma.creditRequest.updateMany({
      where: { id, status: RequestStatus.PENDING, expiresAt: { gt: now } },
      data: { status, decidedById: parentId, decidedAt: now, declineReason },
    });
    if (count === 0) throw ruleViolation('REQUEST_CLOSED', 'This request is already closed');
  }
}

export const requestsService = new RequestsService(prisma, topupsService, notificationsService);
