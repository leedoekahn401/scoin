import type { Prisma, PrismaClient } from '@prisma/client';
import {
  Role,
  SESSION_IDLE_MINUTES,
  UserStatus,
  type LoginDto,
  type LoginResult,
  type Me,
} from '@schoolcoin/types';
import jwt from 'jsonwebtoken';
import { createHmac, randomBytes } from 'node:crypto';
import { unauthenticated } from '../../common/errors/http-errors';
import { verifySecret } from '../../common/utils/hash';
import { z } from '../../common/zod';
import { config } from '../../config';
import { prisma } from '../../prisma';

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

    const expiresIn = config.jwt.accessTtlSeconds;
    const accessToken = jwt.sign(
      { sub: user.id, email: user.email ?? '', role: user.role },
      config.jwt.accessSecret,
      { expiresIn },
    );
    const refreshToken = randomBytes(32).toString('base64url');
    const tokenHash = createHmac('sha256', config.jwt.refreshSecret)
      .update(refreshToken)
      .digest('hex');
    const refreshExpiresAt = new Date(Date.now() + SESSION_IDLE_MINUTES[user.role] * 60_000);

    await this.prisma.refreshToken.create({
      data: { userId: user.id, tokenHash, expiresAt: refreshExpiresAt },
    });

    const result = { accessToken, expiresIn, user: toMe(user) } satisfies LoginResult;
    return { result, refreshToken, refreshExpiresAt };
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
