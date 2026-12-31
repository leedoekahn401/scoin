import { CardStatus, Prisma, RequestStatus, type PrismaClient } from '@prisma/client';
import type {
  ChildDetail,
  ChildSummary,
  CreateStudentDto,
  ImportStudentsResult,
  LedgerRefType,
  Paginated,
  Student,
  StudentDetailAdmin,
  StudentListItem,
  Transaction,
  UpdateStudentDto,
} from '@schoolcoin/types';
import {
  conflict,
  ensureFound,
  forbidden,
  isUniqueViolation,
  ruleViolation,
} from '../../common/errors/http-errors';
import { Audited } from '../../common/http/audited';
import { dateRange, paginate, type PageParams } from '../../common/http/query';
import { hashSecret } from '../../common/utils/hash';
import { prisma } from '../../prisma';
import { walletService, type WalletService } from '../wallet/wallet.service';
import {
  createStudentSchema,
  type ChildTransactionsQuery,
  type ListStudentsQuery,
} from './dto/students.dto';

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

const studentBaseSelect = {
  id: true,
  studentCode: true,
  fullName: true,
  className: true,
  photoUrl: true,
  active: true,
  pinHash: true,
  pinLockedUntil: true,
  dailyLimitCredits: true,
  lowBalanceThreshold: true,
  createdAt: true,
} satisfies Prisma.StudentSelect;

type StudentBaseRow = Prisma.StudentGetPayload<{ select: typeof studentBaseSelect }>;

function toStudent(row: StudentBaseRow): Student {
  return {
    id: row.id,
    studentCode: row.studentCode,
    fullName: row.fullName,
    className: row.className,
    photoUrl: row.photoUrl,
    active: row.active,
    hasPin: row.pinHash !== null,
    pinLockedUntil: row.pinLockedUntil?.toISOString() ?? null,
    dailyLimitCredits: row.dailyLimitCredits,
    lowBalanceThreshold: row.lowBalanceThreshold,
    createdAt: row.createdAt.toISOString(),
  };
}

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
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ChildDetail> {
    const link = await db.parentStudent.findUnique({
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
    const summary = await this.toChildSummary(student, now, db);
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

  /** FR-FAM-04, UC-03: read the linked child's side of each ledger movement. */
  async childTransactions(
    parentId: string,
    studentId: string,
    query: ChildTransactionsQuery,
  ): Promise<Paginated<Transaction>> {
    return this.prisma.$transaction(
      async (tx) => {
        const link = await tx.parentStudent.findUnique({
          where: { parentId_studentId: { parentId, studentId } },
          select: { student: { select: { wallet: { select: { id: true } } } } },
        });
        if (!link) throw forbidden('Not your child');
        const wallet = ensureFound(link.student.wallet, 'Wallet');
        return this.walletTransactions(
          {
            walletId: wallet.id,
            createdAt: dateRange(query),
            ...(query.type && { transaction: { type: query.type } }),
          },
          query,
          tx,
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** FR-ADM-01: paginated list of students for the admin portal. */
  async listAdmin(query: ListStudentsQuery): Promise<Paginated<StudentListItem>> {
    const search = query.search || undefined;
    const where: Prisma.StudentWhereInput = {
      ...(query.className && { className: query.className }),
      ...(query.active !== undefined && { active: query.active }),
      ...(search && {
        OR: [
          { fullName: { contains: search, mode: 'insensitive' } },
          { studentCode: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };

    const page = await paginate(
      query,
      (args) =>
        this.prisma.student.findMany({
          where,
          orderBy: [{ className: 'asc' }, { fullName: 'asc' }, { id: 'asc' }],
          select: {
            ...studentBaseSelect,
            wallet: { select: { balanceCredits: true } },
            cards: {
              where: { status: { not: CardStatus.REPLACED } },
              orderBy: [{ status: 'asc' }, { issuedAt: 'desc' }, { id: 'desc' }],
              take: 1,
              select: { status: true },
            },
            _count: { select: { parents: true } },
          },
          ...args,
        }),
      () => this.prisma.student.count({ where }),
    );

    return {
      ...page,
      items: page.items.map((row) => ({
        ...toStudent(row),
        balanceCredits: row.wallet?.balanceCredits ?? 0,
        cardStatus: row.cards[0]?.status ?? null,
        parentCount: row._count.parents,
      })),
    };
  }

  /** FR-ADM-01: student detail with wallet, cards and linked parents. */
  async getAdmin(id: string): Promise<StudentDetailAdmin> {
    const student = ensureFound(
      await this.prisma.student.findUnique({
        where: { id },
        select: {
          ...studentBaseSelect,
          wallet: { select: { id: true, studentId: true, balanceCredits: true } },
          cards: {
            orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              studentId: true,
              code: true,
              status: true,
              issuedAt: true,
              issuedById: true,
            },
          },
          parents: {
            orderBy: [{ linkedAt: 'asc' }, { parentId: 'asc' }],
            select: {
              linkedAt: true,
              parent: { select: { id: true, fullName: true, email: true, phone: true } },
            },
          },
        },
      }),
      'Student',
    );
    const wallet = ensureFound(student.wallet, 'Wallet');

    return {
      ...toStudent(student),
      wallet: {
        id: wallet.id,
        studentId: wallet.studentId ?? student.id,
        balanceCredits: wallet.balanceCredits,
      },
      cards: student.cards.map((card) => ({
        id: card.id,
        studentId: card.studentId,
        code: card.code,
        status: card.status,
        issuedAt: card.issuedAt.toISOString(),
        issuedById: card.issuedById,
      })),
      parents: student.parents.map(({ linkedAt, parent }) => ({
        id: parent.id,
        fullName: parent.fullName,
        email: parent.email,
        phone: parent.phone,
        linkedAt: linkedAt.toISOString(),
      })),
    };
  }

  /** FR-ADM-01: wallet transaction history for the admin student page (docs/frontend/API-NOTES.md). */
  async adminTransactions(studentId: string, query: PageParams): Promise<Paginated<Transaction>> {
    const student = ensureFound(
      await this.prisma.student.findUnique({
        where: { id: studentId },
        select: { wallet: { select: { id: true } } },
      }),
      'Student',
    );
    const wallet = ensureFound(student.wallet, 'Wallet');
    return this.walletTransactions({ walletId: wallet.id }, query);
  }

  private async walletTransactions(
    where: Prisma.LedgerEntryWhereInput,
    query: PageParams,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Paginated<Transaction>> {
    const page = await paginate(
      query,
      (args) =>
        db.ledgerEntry.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: { transaction: { include: { actor: { select: { fullName: true } } } } },
          ...args,
        }),
      () => db.ledgerEntry.count({ where }),
    );

    const orderIds = page.items
      .filter((entry) => entry.transaction.refType === 'ORDER')
      .map((entry) => entry.transaction.refId);

    const orderItems =
      orderIds.length > 0
        ? await db.orderItem.findMany({
            where: { orderId: { in: orderIds } },
            orderBy: { createdAt: 'asc' },
          })
        : [];

    return {
      ...page,
      items: page.items.map((entry) => {
        const tx = entry.transaction;
        return {
          id: entry.id.toString(),
          walletId: entry.walletId,
          type: tx.type,
          amountCredits: entry.amountCredits,
          balanceAfter: entry.balanceAfter,
          refType: tx.refType as LedgerRefType,
          refId: tx.refId,
          actorId: tx.actorId,
          note: tx.note,
          createdAt: entry.createdAt.toISOString(),
          actorName: tx.actor?.fullName ?? (tx.type === 'TOPUP_SEPAY' ? 'SePay' : null),
          ...(tx.refType === 'ORDER' && {
            items: orderItems
              .filter((item) => item.orderId === tx.refId)
              .map((item) => ({
                id: item.id,
                orderId: item.orderId,
                menuItemId: item.menuItemId,
                nameSnapshot: item.nameSnapshot,
                unitPriceCredits: item.unitPriceCredits,
                quantity: item.quantity,
              })),
          }),
        };
      }),
    };
  }

  /** FR-ADM-01, FR-WAL-01: create a student with a 0-credit wallet. */
  async create(dto: CreateStudentDto): Promise<Student> {
    const studentCode = dto.studentCode.toUpperCase();
    try {
      const created = await this.prisma.student.create({
        data: {
          studentCode,
          fullName: dto.fullName,
          className: dto.className,
          photoUrl: dto.photoUrl ? dto.photoUrl : null,
          wallet: { create: {} },
        },
        select: studentBaseSelect,
      });
      return toStudent(created);
    } catch (err) {
      if (isUniqueViolation(err, 'studentCode')) {
        throw conflict('STUDENT_CODE_TAKEN', 'Student code already exists', { studentCode });
      }
      throw err;
    }
  }

  /** FR-ADM-01: CSV import (`studentCode,fullName,className[,photoUrl]`), per-row result. */
  async importCsv(csv: string): Promise<ImportStudentsResult> {
    const rows: ImportStudentsResult['rows'] = [];
    let created = 0;

    const lines = csv.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]?.trim() ?? '';
      if (!line || (index === 0 && /student|mã/i.test(line))) continue;

      const [rawCode = '', rawName = '', rawClass = '', rawPhoto] = line
        .split(',')
        .map((cell) => cell.trim());

      const parsed = createStudentSchema.safeParse({
        studentCode: rawCode,
        fullName: rawName,
        className: rawClass,
        photoUrl: rawPhoto || null,
      });

      if (!parsed.success) {
        rows.push({
          line: index + 1,
          studentCode: rawCode,
          ok: false,
          error: parsed.error.issues[0]?.message ?? 'Invalid row',
        });
        continue;
      }

      try {
        await this.create(parsed.data);
        created += 1;
        rows.push({
          line: index + 1,
          studentCode: parsed.data.studentCode.toUpperCase(),
          ok: true,
        });
      } catch (err) {
        rows.push({
          line: index + 1,
          studentCode: parsed.data.studentCode.toUpperCase(),
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to create student',
        });
      }
    }

    return { created, rows };
  }

  /** FR-ADM-01, BR-14: edit or deactivate a student (balance must be 0 to deactivate). */
  async update(id: string, dto: UpdateStudentDto): Promise<Audited<Student>> {
    const current = ensureFound(
      await this.prisma.student.findUnique({
        where: { id },
        select: {
          ...studentBaseSelect,
          wallet: { select: { balanceCredits: true } },
        },
      }),
      'Student',
    );

    if (dto.active === false && current.active) {
      const balance = current.wallet?.balanceCredits ?? 0;
      if (balance !== 0) {
        throw ruleViolation(
          'STUDENT_HAS_BALANCE',
          'Refund the remaining balance before deactivating this student (BR-14)',
          { balance },
        );
      }
    }

    const studentCode = dto.studentCode !== undefined ? dto.studentCode.toUpperCase() : undefined;

    try {
      const updated = await this.prisma.student.update({
        where: { id },
        data: {
          ...(studentCode !== undefined && { studentCode }),
          ...(dto.fullName !== undefined && { fullName: dto.fullName }),
          ...(dto.className !== undefined && { className: dto.className }),
          ...(dto.photoUrl !== undefined && { photoUrl: dto.photoUrl ? dto.photoUrl : null }),
          ...(dto.active !== undefined && { active: dto.active }),
        },
        select: studentBaseSelect,
      });
      return new Audited(toStudent(updated), toStudent(current));
    } catch (err) {
      if (isUniqueViolation(err, 'studentCode')) {
        throw conflict('STUDENT_CODE_TAKEN', 'Student code already exists', { studentCode });
      }
      throw err;
    }
  }

  /** FR-ADM-03, NFR-SEC-02: set or reset a student's 4-digit PIN and clear any lockout. */
  async setPin(id: string, pin: string): Promise<void> {
    ensureFound(
      await this.prisma.student.findUnique({ where: { id }, select: { id: true } }),
      'Student',
    );
    const pinHash = await hashSecret(pin);
    await this.prisma.student.update({
      where: { id },
      data: { pinHash, pinFailedCount: 0, pinLockedUntil: null },
    });
  }

  private async toChildSummary(
    student: ChildSummaryRow,
    now: Date,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ChildSummary> {
    const wallet = ensureFound(student.wallet, 'Wallet');
    return {
      studentId: student.id,
      fullName: student.fullName,
      className: student.className,
      photoUrl: student.photoUrl,
      balanceCredits: wallet.balanceCredits,
      spentTodayCredits: await this.wallets.todaySpent(db, wallet.id, now),
      dailyLimitCredits: student.dailyLimitCredits,
      lowBalanceThreshold: student.lowBalanceThreshold,
      cardStatus: student.cards[0]?.status ?? null,
      pendingRequests: student._count.requests,
    };
  }
}

export const studentsService = new StudentsService(prisma, walletService);
