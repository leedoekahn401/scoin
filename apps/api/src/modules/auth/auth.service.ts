import type { PrismaClient } from '@prisma/client';
import { UserStatus, type Me } from '@schoolcoin/types';
import { unauthenticated } from '../../common/errors/http-errors';
import { z } from '../../common/zod';
import { prisma } from '../../prisma';

const emailPrefsSchema = z.object({
  TOPUP_PAID: z.boolean(),
  LOW_BALANCE: z.boolean(),
  NEW_REQUEST: z.boolean(),
  CARD_LOCKED: z.boolean(),
});

/** BE-1 — login, refresh, logout, register-parent, reset. */
export class AuthService {
  constructor(private readonly prisma: PrismaClient) {}

  async me(userId: string): Promise<Me> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        email: true,
        username: true,
        phone: true,
        fullName: true,
        status: true,
        createdAt: true,
        emailPrefs: true,
      },
    });

    if (!user || user.status !== UserStatus.ACTIVE) throw unauthenticated();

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
}

export const authService = new AuthService(prisma);
