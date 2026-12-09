import type { AssignPaymentDto, IgnorePaymentDto } from '@schoolcoin/types';
import { z } from '../../../common/zod';

export const assignPaymentSchema = z
  .object({
    studentId: z.guid(),
    note: z.string().trim().max(500).optional(),
  })
  .openapi('AssignPaymentDto') satisfies z.ZodType<AssignPaymentDto>;

export const ignorePaymentSchema = z
  .object({ reason: z.string().trim().min(1).max(200) })
  .openapi('IgnorePaymentDto') satisfies z.ZodType<IgnorePaymentDto>;
