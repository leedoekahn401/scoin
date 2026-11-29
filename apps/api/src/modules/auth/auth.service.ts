import type { Prisma, PrismaClient } from '@prisma/client';
import {
  Role,
  RULES,
  SESSION_IDLE_MINUTES,
  UserStatus,
  type ChangePasswordDto,
  type ForgotPasswordDto,
  type LoginDto,
  type LoginResult,
  type Me,
} from '@schoolcoin/types';
import jwt from 'jsonwebtoken';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { badRequest, unauthenticated } from '../../common/errors/http-errors';
import { hashSecret, verifySecret } from '../../common/utils/hash';
import { z } from '../../common/zod';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { mailService } from '../notifications/mail.service';

const emailPrefsSchema = z.object({
  TOPUP_PAID: z.boolean(),
  LOW_BALANCE: z.boolean(),
  NEW_REQUEST: z.boolean(),
  CARD_LOCKED: z.boolean(),
});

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

/** BE-1 — login, refresh, logout, register-parent, reset. */
export class AuthService {
  constructor(private readonly prisma: PrismaClient) {}

  async login(dto: LoginDto) {
    const identifier = dto.identifier.trim().toLowerCase();
    const byEmail = identifier.includes('@');
    const user = await this.prisma.user.findUnique({
      where: byEmail
        ? { email: identifier, role: { not: Role.CASHIER } }
        : { username: identifier, role: Role.CASHIER },
      select: { ...profileSelect, passwordHash: true },
    });

    if (
      !user ||
      user.status !== UserStatus.ACTIVE ||
      !(await verifySecret(user.passwordHash, dto.password))
    ) {
      throw unauthenticated('Invalid credentials', 'INVALID_CREDENTIALS');
    }

    const { accessToken, expiresIn, refreshToken, refreshExpiresAt } = await this.issueSession(
      this.prisma,
      user,
    );
    const result: LoginResult = { accessToken, expiresIn, user: toMe(user) };
    return { result, refreshToken, refreshExpiresAt };
  }

  async refresh(token: string | undefined) {
    if (!token) throw unauthenticated();
    const tokenHash = hashRefreshToken(token);
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      // Claim the old token once, even when two requests race to refresh it.
      const { count } = await tx.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      });
      if (!count) throw unauthenticated();

      const { user } = await tx.refreshToken.findUniqueOrThrow({
        where: { tokenHash },
        select: { user: { select: { id: true, email: true, role: true, status: true } } },
      });
      if (user.status !== UserStatus.ACTIVE) throw unauthenticated();

      const { accessToken, refreshToken, refreshExpiresAt } = await this.issueSession(tx, user);
      return { result: { accessToken }, refreshToken, refreshExpiresAt };
    });
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;

    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashRefreshToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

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

  async me(userId: string): Promise<Me> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: profileSelect,
    });

    if (!user || user.status !== UserStatus.ACTIVE) throw unauthenticated();

    return toMe(user);
  }
}

export const authService = new AuthService(prisma);
