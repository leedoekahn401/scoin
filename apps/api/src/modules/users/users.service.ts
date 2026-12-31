import { type Prisma, type PrismaClient } from '@prisma/client';
import {
  Capability,
  Role,
  UserStatus,
  can,
  type CreateUserDto,
  type Paginated,
  type UpdateUserDto,
  type UserProfile,
} from '@schoolcoin/types';
import {
  badRequest,
  conflict,
  ensureFound,
  forbidden,
  isUniqueViolation,
} from '../../common/errors/http-errors';
import { Audited } from '../../common/http/audited';
import type { AuthUser } from '../../common/http/auth';
import { paginate } from '../../common/http/query';
import { hashSecret } from '../../common/utils/hash';
import { prisma } from '../../prisma';
import type { ListUsersQuery } from './dto/users.dto';

const userProfileSelect = {
  id: true,
  role: true,
  email: true,
  username: true,
  phone: true,
  fullName: true,
  status: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type UserProfileRow = Prisma.UserGetPayload<{ select: typeof userProfileSelect }>;

function toUserProfile(user: UserProfileRow): UserProfile {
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

/** BE-4 — FR-ADM-04: staff accounts and roles. */
export class UsersService {
  constructor(private readonly prisma: PrismaClient) {}

  /** FR-ADM-04: a cafeteria manager sees cashiers only. */
  async list(actor: AuthUser, query: ListUsersQuery): Promise<Paginated<UserProfile>> {
    const canManageStaff = can(actor.role, Capability.MANAGE_STAFF);
    const canManageCashiers = can(actor.role, Capability.MANAGE_CASHIERS);
    if (!canManageStaff && !canManageCashiers) {
      throw forbidden('Not permitted to list staff users');
    }

    if (!canManageStaff && query.role && query.role !== Role.CASHIER) {
      return { items: [], page: query.page, pageSize: query.pageSize, total: 0 };
    }

    const search = query.search || undefined;
    const where: Prisma.UserWhereInput = {
      role: !canManageStaff ? Role.CASHIER : (query.role ?? { not: Role.PARENT }),
      ...(search && {
        OR: [
          { fullName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { username: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };

    const page = await paginate(
      query,
      (args) =>
        this.prisma.user.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          select: userProfileSelect,
          ...args,
        }),
      () => this.prisma.user.count({ where }),
    );

    return { ...page, items: page.items.map(toUserProfile) };
  }

  /** FR-ADM-04: a cafeteria manager creates cashiers only. */
  async create(actor: AuthUser, dto: CreateUserDto): Promise<UserProfile> {
    const allowed =
      can(actor.role, Capability.MANAGE_STAFF) ||
      (dto.role === Role.CASHIER && can(actor.role, Capability.MANAGE_CASHIERS));
    if (!allowed) {
      throw forbidden('Cafeteria managers can only create cashier accounts');
    }

    let email: string | null = null;
    let username: string | null = null;
    if (dto.role === Role.CASHIER) {
      if (!dto.username) {
        throw badRequest('Username is required for cashier accounts', { field: 'username' });
      }
      username = dto.username.toLowerCase();
    } else {
      if (!dto.email) {
        throw badRequest('Email is required for this role', { field: 'email' });
      }
      email = dto.email.toLowerCase();
    }

    const passwordHash = await hashSecret(dto.password);

    try {
      const created = await this.prisma.user.create({
        data: {
          role: dto.role,
          fullName: dto.fullName,
          email,
          username,
          phone: dto.phone || null,
          passwordHash,
          status: UserStatus.ACTIVE,
        },
        select: userProfileSelect,
      });
      return toUserProfile(created);
    } catch (err) {
      if (isUniqueViolation(err, 'email')) {
        throw conflict('EMAIL_TAKEN', 'Email is already in use', { email });
      }
      if (isUniqueViolation(err, 'username')) {
        throw conflict('USERNAME_TAKEN', 'Username is already in use', { username });
      }
      throw err;
    }
  }

  /** FR-ADM-04: a cafeteria manager changes and deactivates cashiers only. */
  async update(actor: AuthUser, id: string, dto: UpdateUserDto): Promise<Audited<UserProfile>> {
    const target = ensureFound(
      await this.prisma.user.findUnique({ where: { id }, select: userProfileSelect }),
      'User',
    );

    if (target.role === Role.PARENT) {
      throw forbidden('Parent accounts cannot be modified through staff management');
    }

    const canManageStaff = can(actor.role, Capability.MANAGE_STAFF);
    const canManageThisCashier =
      target.role === Role.CASHIER &&
      can(actor.role, Capability.MANAGE_CASHIERS) &&
      (dto.role === undefined || dto.role === Role.CASHIER);
    if (!canManageStaff && !canManageThisCashier) {
      throw forbidden('Not permitted to update this user');
    }

    if (dto.role !== undefined && dto.role !== target.role) {
      if (dto.role === Role.CASHIER && !target.username) {
        throw badRequest('Cannot assign CASHIER role to an account without a username', {
          field: 'role',
        });
      }
      if (dto.role !== Role.CASHIER && !target.email) {
        throw badRequest('Cannot assign a non-CASHIER role to an account without an email', {
          field: 'role',
        });
      }
    }

    const passwordHash = dto.password ? await hashSecret(dto.password) : undefined;
    const data: Prisma.UserUpdateInput = {
      ...(dto.fullName !== undefined && { fullName: dto.fullName }),
      ...(dto.phone !== undefined && { phone: dto.phone || null }),
      ...(dto.role !== undefined && { role: dto.role }),
      ...(dto.status !== undefined && { status: dto.status }),
      ...(dto.status === UserStatus.ACTIVE && { failedLogins: 0, lockedUntil: null }),
      ...(passwordHash !== undefined && { passwordHash, failedLogins: 0, lockedUntil: null }),
    };

    const shouldRevokeSessions =
      dto.status === UserStatus.DEACTIVATED || passwordHash !== undefined;

    if (shouldRevokeSessions) {
      const updated = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.update({ where: { id }, data, select: userProfileSelect });
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return user;
      });
      return new Audited(toUserProfile(updated), toUserProfile(target));
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data,
      select: userProfileSelect,
    });
    return new Audited(toUserProfile(updated), toUserProfile(target));
  }
}

export const usersService = new UsersService(prisma);
