import type { CreateAdjustmentDto } from '@schoolcoin/types';
import { z } from '../../../common/zod';

/** BR-10: a signed correction; the mock contract caps it at ±1,000,000 credits. */
export const createAdjustmentSchema = z
  .object({
    studentId: z.guid(),
    amountCredits: z
      .number()
      .int()
      .min(-1_000_000)
      .max(1_000_000)
      .refine((n) => n !== 0, 'Amount cannot be zero'),
    reason: z.string().trim().min(1).max(200),
  })
  .openapi('CreateAdjustmentDto') satisfies z.ZodType<CreateAdjustmentDto>;
