import type { CashTopUpDto } from '@schoolcoin/types';
import { z } from '../../../common/zod';

export const cashTopUpSchema = z
  .object({
    studentId: z.guid(),
    amountCredits: z.number().int().min(1).max(100_000),
    note: z.string().trim().max(500).optional(),
  })
  .openapi('CashTopUpDto') satisfies z.ZodType<CashTopUpDto>;
