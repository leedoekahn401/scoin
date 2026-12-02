import type { CreateParentDto, LinkParentDto } from '@schoolcoin/types';
import { z } from '../../../common/zod';

export const createParentSchema = z
  .object({
    fullName: z.string().trim().min(1).max(100),
    email: z.string().trim().email().max(200),
    phone: z.string().trim().max(30).optional(),
    studentIds: z.array(z.guid()).min(1).max(20),
  })
  .openapi('CreateParentDto') satisfies z.ZodType<CreateParentDto>;

export const linkParentSchema = z
  .object({
    parentId: z.guid(),
  })
  .openapi('LinkParentDto') satisfies z.ZodType<LinkParentDto>;
