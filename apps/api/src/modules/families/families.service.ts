import { type Prisma, type PrismaClient } from '@prisma/client';
import {
  Role,
  RULES,
  UserStatus,
  type CreateParentDto,
  type LinkedParent,
  type UserProfile,
} from '@schoolcoin/types';
import { randomBytes } from 'node:crypto';
import {
  badRequest,
  conflict,
  ensureFound,
  isUniqueViolation,
  notFound,
  ruleViolation,
} from '../../common/errors/http-errors';
import { Audited } from '../../common/http/audited';
import { sha256 } from '../../common/utils/codes';
import { hashSecret } from '../../common/utils/hash';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { mailService, type MailService } from '../notifications/mail.service';

const parentProfileSelect = {
  id: true,
  role: true,
  email: true,
  username: true,
  phone: true,
  fullName: true,
  status: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type ParentProfileRow = Prisma.UserGetPayload<{ select: typeof parentProfileSelect }>;

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function toUserProfile(user: ParentProfileRow): UserProfile {
  return {
    id: user.id,
    role: user.role,
    email: user.email,
    username: user.username,
    phone: user.phone,
    fullName: user.fullName,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
  };
}

/** BE-4 — FR-FAM-01, FR-FAM-03, FR-FAM-05: preset parent accounts and student links. */
export class FamiliesService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly mail: MailService,
  ) {}

  /**
   * FR-FAM-01, FR-FAM-03, FR-AUTH-02: create a preset parent account linked to one or more
   * students and email a single-use password setup link valid for 12 hours.
   */
  async createParent(dto: CreateParentDto, now: Date = new Date()): Promise<UserProfile> {
    const studentIds = Array.from(new Set(dto.studentIds));
    const email = dto.email.toLowerCase();
    const phone = dto.phone || null;

    // Random unguessable password until the parent completes setup via /auth/reset-password.
    const passwordHash = await hashSecret(randomBytes(24).toString('base64url'));
    const token = randomBytes(32).toString('base64url');
    const tokenHash = sha256(token);
    const expiresAt = new Date(now.getTime() + RULES.PASSWORD_SETUP_HOURS * 60 * 60_000);

    let created: ParentProfileRow;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const students = await tx.student.findMany({
          where: { id: { in: studentIds } },
          select: { id: true, _count: { select: { parents: true } } },
        });
        if (students.length !== studentIds.length) {
          throw notFound('Student');
        }
        for (const student of students) {
          if (student._count.parents >= RULES.MAX_PARENTS_PER_STUDENT) {
            throw ruleViolation(
              'PARENT_LIMIT_REACHED',
              'A student can be linked to at most two parent accounts',
              { studentId: student.id, maxParents: RULES.MAX_PARENTS_PER_STUDENT },
            );
          }
        }

        const user = await tx.user.create({
          data: {
            role: Role.PARENT,
            fullName: dto.fullName,
            email,
            username: null,
            phone,
            passwordHash,
            status: UserStatus.ACTIVE,
            mustChangePassword: true,
            children: {
              create: studentIds.map((studentId) => ({ studentId })),
            },
          },
          select: parentProfileSelect,
        });

        await tx.passwordResetToken.create({
          data: { userId: user.id, tokenHash, expiresAt },
        });

        return user;
      });
    } catch (err) {
      if (isUniqueViolation(err, 'email')) {
        throw conflict('EMAIL_TAKEN', 'Email is already in use', { email });
      }
      throw err;
    }

    const link = new URL('/reset-password', config.appUrls.parent);
    link.searchParams.set('token', token);
    try {
      await this.mail.send(
        email,
        'Thiết lập mật khẩu tài khoản SchoolCoin',
        `<p>Chào ${escapeHtml(dto.fullName)},</p><p>Nhà trường đã tạo tài khoản phụ huynh SchoolCoin cho bạn. Vui lòng <a href="${link.href}">nhấn vào đây để thiết lập mật khẩu</a>.</p><p>Liên kết có hiệu lực trong ${RULES.PASSWORD_SETUP_HOURS} giờ và chỉ sử dụng một lần.</p>`,
      );
    } catch {
      console.error('[families] Could not send parent password setup email');
    }

    return toUserProfile(created);
  }

  /** FR-FAM-01, FR-FAM-03: link an existing parent account to a student (max 2 parents). */
  async linkParent(studentId: string, parentId: string): Promise<LinkedParent> {
    return this.prisma.$transaction(async (tx) => {
      const student = ensureFound(
        await tx.student.findUnique({
          where: { id: studentId },
          select: { id: true, parents: { select: { parentId: true } } },
        }),
        'Student',
      );

      const parent = ensureFound(
        await tx.user.findUnique({
          where: { id: parentId },
          select: { id: true, role: true, fullName: true, email: true, phone: true },
        }),
        'Parent',
      );
      if (parent.role !== Role.PARENT) {
        throw badRequest('User is not a parent account', { field: 'parentId' });
      }

      if (student.parents.some((link) => link.parentId === parentId)) {
        throw conflict('ALREADY_LINKED', 'Parent is already linked to this student');
      }
      if (student.parents.length >= RULES.MAX_PARENTS_PER_STUDENT) {
        throw ruleViolation(
          'PARENT_LIMIT_REACHED',
          'A student can be linked to at most two parent accounts',
          { studentId, maxParents: RULES.MAX_PARENTS_PER_STUDENT },
        );
      }

      const link = await tx.parentStudent.create({
        data: { studentId, parentId },
      });

      return {
        id: parent.id,
        fullName: parent.fullName,
        email: parent.email,
        phone: parent.phone,
        linkedAt: link.linkedAt.toISOString(),
      };
    });
  }

  /** FR-FAM-05: unlink a parent account from a student. */
  async unlinkParent(studentId: string, parentId: string): Promise<Audited<null>> {
    const deleted = await this.prisma.parentStudent.deleteMany({
      where: { studentId, parentId },
    });
    if (deleted.count === 0) {
      throw notFound('Parent-student link');
    }
    return new Audited(null, { parentId });
  }
}

export const familiesService = new FamiliesService(prisma, mailService);
