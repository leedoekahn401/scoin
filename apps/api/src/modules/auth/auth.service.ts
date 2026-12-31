import type { Prisma, PrismaClient } from '@prisma/client';
import {
  Role,
  RULES,
  SESSION_IDLE_MINUTES,
  UserStatus,
  type ChangePasswordDto,
  type EmailPrefs,
  type ForgotPasswordDto,
  type LoginDto,
  type LoginResult,
  type Me,
  type ResetPasswordDto,
  type UpdateMeDto,
} from '@schoolcoin/types';
import jwt from 'jsonwebtoken';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  badRequest,
  forbidden,
  ruleViolation,
  unauthenticated,
} from '../../common/errors/http-errors';
import { hashSecret, verifySecret } from '../../common/utils/hash';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { mailService } from '../notifications/mail.service';
import { emailPrefsSchema } from './dto/update-me.dto';

const defaultEmailPrefs: EmailPrefs = {
  TOPUP_PAID: true,
  LOW_BALANCE: true,
  NEW_REQUEST: true,
  CARD_LOCKED: true,
};
const partialEmailPrefsSchema = emailPrefsSchema.partial();

const profileSelect = {
  id: true,
  role: true,
  email: true,
  username: true,
  phone: true,
  fullName: true,
  status: true,
  createdAt: true,
  emailPrefs: true,
} satisfies Prisma.UserSelect;

function toMe(user: Prisma.UserGetPayload<{ select: typeof profileSelect }>): Me {
  const prefs = emailPrefsSchema.safeParse(user.emailPrefs);
  return {
    id: user.id,
    role: user.role,
    email: user.email,
    username: user.username,
    phone: user.phone,
    fullName: user.fullName,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
    emailPrefs: prefs.success ? prefs.data : null,
  };
}

function hashRefreshToken(token: string): string {
  return createHmac('sha256', config.jwt.refreshSecret).update(token).digest('hex');
}

function hashPasswordResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function invalidResetToken() {
  return ruleViolation('RESET_TOKEN_INVALID', 'The password reset token is invalid or expired');
}

function accountLocked(lockedUntil: Date) {
  return ruleViolation('ACCOUNT_LOCKED', 'The account is temporarily locked', {
    lockedUntil: lockedUntil.toISOString(),
  });
}

type AuthAccount = {
  id: string;
  email: string | null;
  role: Role;
  status: UserStatus;
  passwordHash: string;
  emailPrefs: Prisma.JsonValue;
  failedLogins: number;
  lockedUntil: Date | null;
};

async function lockAuthAccount(tx: Prisma.TransactionClient, id: string) {
  // Lock the account before touching its tokens so reset and session issuance can serialize safely.
  const [user] = await tx.$queryRaw<AuthAccount[]>`
    SELECT "id", "email", "role"::text AS "role", "status"::text AS "status", "passwordHash", "emailPrefs", "failedLogins", "lockedUntil"
    FROM "users" WHERE "id" = ${id} FOR NO KEY UPDATE`;
  return user;
}

/** BE-3 — login, refresh, logout, reset. */
export class AuthService {
  constructor(private readonly prisma: PrismaClient) {}

  /** FR-AUTH-01, FR-AUTH-06: 5 wrong passwords lock the account for 15 minutes. */
  async login(dto: LoginDto) {
    const identifier = dto.identifier.trim().toLowerCase();
    const byEmail = identifier.includes('@');
    const user = await this.prisma.user.findUnique({
      where: byEmail
        ? { email: identifier, role: { not: Role.CASHIER } }
        : { username: identifier, role: Role.CASHIER },
      select: { ...profileSelect, passwordHash: true, lockedUntil: true },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw unauthenticated('Invalid credentials', 'INVALID_CREDENTIALS');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) throw accountLocked(user.lockedUntil);
    const passwordMatches = await verifySecret(user.passwordHash, dto.password);

    const attempt = await this.prisma.$transaction(async (tx) => {
      const current = await lockAuthAccount(tx, user.id);
      if (
        !current ||
        current.status !== UserStatus.ACTIVE ||
        current.passwordHash !== user.passwordHash
      ) {
        return { kind: 'invalid' } as const;
      }
      const now = new Date();
      if (current.lockedUntil && current.lockedUntil > now) {
        return { kind: 'locked', lockedUntil: current.lockedUntil } as const;
      }
      if (!passwordMatches) {
        const failedLogins = (current.lockedUntil ? 0 : current.failedLogins) + 1;
        const lockAccount = failedLogins >= RULES.LOGIN_MAX_ATTEMPTS;
        await tx.user.update({
          where: { id: current.id },
          data: {
            failedLogins: lockAccount ? 0 : failedLogins,
            lockedUntil: lockAccount
              ? new Date(now.getTime() + RULES.LOGIN_LOCK_MINUTES * 60_000)
              : null,
          },
        });
        return { kind: 'invalid' } as const;
      }

      if (current.failedLogins || current.lockedUntil) {
        await tx.user.update({
          where: { id: current.id },
          data: { failedLogins: 0, lockedUntil: null },
        });
      }
      const { accessToken, expiresIn, refreshToken, refreshExpiresAt } = await this.issueSession(
        tx,
        current,
      );
      const result: LoginResult = { accessToken, expiresIn, user: toMe({ ...user, ...current }) };
      return { kind: 'success', session: { result, refreshToken, refreshExpiresAt } } as const;
    });

    // Throw after the transaction commits so a failed login still persists its counter.
    if (attempt.kind === 'locked') throw accountLocked(attempt.lockedUntil);
    if (attempt.kind === 'invalid')
      throw unauthenticated('Invalid credentials', 'INVALID_CREDENTIALS');
    return attempt.session;
  }

  /** FR-AUTH-05: trades a refresh token for a new one, once. */
  async refresh(token: string | undefined) {
    if (!token) throw unauthenticated();
    const tokenHash = hashRefreshToken(token);
    return this.prisma.$transaction(async (tx) => {
      const session = await tx.refreshToken.findUnique({
        where: { tokenHash },
        select: { userId: true },
      });
      if (!session) throw unauthenticated();
      const user = await lockAuthAccount(tx, session.userId);
      if (!user || user.status !== UserStatus.ACTIVE) throw unauthenticated();

      const now = new Date();
      // Claim the old token once, even when two requests race to refresh it.
      const { count } = await tx.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      });
      if (!count) throw unauthenticated();

      const { accessToken, refreshToken, refreshExpiresAt } = await this.issueSession(tx, user);
      return { result: { accessToken }, refreshToken, refreshExpiresAt };
    });
  }

  /** FR-AUTH-05 */
  async logout(token: string | undefined): Promise<void> {
    if (!token) return;

    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashRefreshToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** FR-AUTH-02 */
  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, passwordHash: true },
    });
    if (!user || user.status !== UserStatus.ACTIVE) throw unauthenticated();
    if (!(await verifySecret(user.passwordHash, dto.currentPassword))) {
      throw unauthenticated('Invalid credentials', 'INVALID_CREDENTIALS');
    }
    if (dto.newPassword === dto.currentPassword) {
      throw badRequest('The new password must differ from the current password', {
        field: 'newPassword',
      });
    }

    const passwordHash = await hashSecret(dto.newPassword);
    // Keep a concurrent password change or account deactivation from being overwritten.
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, status: UserStatus.ACTIVE, passwordHash: user.passwordHash },
      data: { passwordHash, mustChangePassword: false },
    });
    if (!count) throw unauthenticated('Invalid credentials', 'INVALID_CREDENTIALS');
  }

  /** FR-AUTH-03 */
  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase(), status: UserStatus.ACTIVE },
      select: { id: true, email: true, role: true },
    });
    if (!user?.email) return;

    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashPasswordResetToken(token);
    const origin = user.role === Role.PARENT ? config.appUrls.parent : config.appUrls.admin;
    const link = new URL('/reset-password', origin);
    link.searchParams.set('token', token);

    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + RULES.PASSWORD_RESET_MINUTES * 60_000),
      },
    });

    // SMTP runs independently of the HTTP response so delivery cannot reveal account existence.
    void this.sendPasswordResetEmail(user.email, link, tokenHash);
  }

  /** FR-AUTH-02, FR-AUTH-03, FR-FAM-01: the setup link and the recovery link both end here. */
  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(dto.token)) throw invalidResetToken();

    const tokenHash = hashPasswordResetToken(dto.token);
    const reset = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { userId: true, usedAt: true, expiresAt: true },
    });
    if (!reset || reset.usedAt || reset.expiresAt <= new Date()) throw invalidResetToken();

    const passwordHash = await hashSecret(dto.password);
    await this.prisma.$transaction(async (tx) => {
      const user = await lockAuthAccount(tx, reset.userId);
      if (!user || user.status !== UserStatus.ACTIVE) throw invalidResetToken();

      const now = new Date();
      const { count } = await tx.passwordResetToken.updateMany({
        where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (!count) throw invalidResetToken();

      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePassword: false, failedLogins: 0, lockedUntil: null },
      });
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
    });
  }

  private async sendPasswordResetEmail(email: string, link: URL, tokenHash: string): Promise<void> {
    try {
      await mailService.send(
        email,
        'Đặt lại mật khẩu SchoolCoin',
        `<p><a href="${link.href}">Đặt lại mật khẩu SchoolCoin</a>.</p><p>Liên kết có hiệu lực trong ${RULES.PASSWORD_RESET_MINUTES} phút.</p>`,
      );
    } catch {
      console.error('[auth] Could not send password reset email');
      // Remove only this attempt; other requests for the same account may have been delivered.
      await this.prisma.passwordResetToken
        .deleteMany({ where: { tokenHash, usedAt: null } })
        .catch(() => {
          console.error('[auth] Could not remove the undelivered password reset token');
        });
    }
  }

  /** FR-AUTH-05: the refresh token lives as long as the role may stay idle. */
  private async issueSession(
    db: Prisma.TransactionClient,
    user: { id: string; email: string | null; role: Role },
  ) {
    const expiresIn = config.jwt.accessTtlSeconds;
    const accessToken = jwt.sign(
      { sub: user.id, email: user.email ?? '', role: user.role },
      config.jwt.accessSecret,
      { expiresIn, jwtid: randomUUID() },
    );
    const refreshToken = randomBytes(32).toString('base64url');
    const refreshExpiresAt = new Date(Date.now() + SESSION_IDLE_MINUTES[user.role] * 60_000);

    await db.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: refreshExpiresAt,
      },
    });

    return { accessToken, expiresIn, refreshToken, refreshExpiresAt };
  }

  /** FR-AUTH-01 */
  async me(userId: string): Promise<Me> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: profileSelect,
    });

    if (!user || user.status !== UserStatus.ACTIVE) throw unauthenticated();

    return toMe(user);
  }

  /** FR-AUTH-02, FR-NOT-04 */
  async updateMe(userId: string, dto: UpdateMeDto): Promise<Me> {
    return this.prisma.$transaction(async (tx) => {
      // Serialize read/merge/write so concurrent updates of different email settings survive.
      const current = await lockAuthAccount(tx, userId);
      if (!current || current.status !== UserStatus.ACTIVE) throw unauthenticated();

      const data: Prisma.UserUpdateInput = {
        fullName: dto.fullName,
        phone: dto.phone === undefined ? undefined : dto.phone || null,
      };
      if (dto.emailPrefs && Object.keys(dto.emailPrefs).length) {
        if (current.role !== Role.PARENT) throw forbidden('Email preferences are for parents');
        const existing = partialEmailPrefsSchema.safeParse(current.emailPrefs);
        data.emailPrefs = { ...defaultEmailPrefs, ...existing.data, ...dto.emailPrefs };
      }

      const updated = await tx.user.update({ where: { id: userId }, data, select: profileSelect });
      return toMe(updated);
    });
  }
}

export const authService = new AuthService(prisma);
