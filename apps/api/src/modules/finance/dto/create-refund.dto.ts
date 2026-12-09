import { RefundMethod, type CreateRefundDto } from '@schoolcoin/types';
import { z } from '../../../common/zod';

export const createRefundSchema = z
  .object({
    studentId: z.guid(),
    amountCredits: z.number().int().min(1),
    method: z.enum(RefundMethod),
    note: z.string().trim().max(500).optional(),
  })
  .openapi('CreateRefundDto') satisfies z.ZodType<CreateRefundDto>;
