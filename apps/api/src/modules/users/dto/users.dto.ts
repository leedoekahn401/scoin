import { ROLES, type CreateUserDto, type UpdateUserDto, type UsersQuery } from '@schoolcoin/types';
import { pageQuery } from '../../../common/http/query';
import { z } from '../../../common/zod';

export const staffRoleSchema = z.enum(['CASHIER', 'CAFE_MANAGER', 'ACCOUNTANT', 'ADMIN']);

export const listUsersQuery = z.object({
  ...pageQuery.shape,
  role: z.enum(ROLES).optional(),
  search: z.string().trim().max(100).optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersQuery>;

// Verify listUsersQuery matches UsersQuery from @schoolcoin/types.
export const _assertUsersQuery: UsersQuery = {} as ListUsersQuery;

export const createUserSchema = z
  .object({
    role: staffRoleSchema,
    fullName: z.string().trim().min(1).max(100),
    email: z.string().trim().email().max(200).optional(),
    username: z.string().trim().min(1).max(40).optional(),
    phone: z.string().trim().max(30).optional(),
    password: z.string().min(8).max(128),
  })
  .openapi('CreateUserDto') satisfies z.ZodType<CreateUserDto>;

export const updateUserSchema = z
  .object({
    fullName: z.string().trim().min(1).max(100).optional(),
    phone: z.string().trim().max(30).optional(),
    role: staffRoleSchema.optional(),
    status: z.enum(['ACTIVE', 'DEACTIVATED']).optional(),
    password: z.string().min(8).max(128).optional(),
  })
  .openapi('UpdateUserDto') satisfies z.ZodType<UpdateUserDto>;
