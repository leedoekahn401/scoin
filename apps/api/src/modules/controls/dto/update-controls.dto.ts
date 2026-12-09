import { DAILY_LIMIT_MAX, DAILY_LIMIT_MIN, type UpdateControlsDto } from '@schoolcoin/types';
import { z } from '../../../common/zod';

export const updateControlsSchema = z
  .object({
    dailyLimitCredits: z
      .number()
      .int()
      .min(DAILY_LIMIT_MIN)
      .max(DAILY_LIMIT_MAX)
      .nullable()
      .optional(),
    lowBalanceThreshold: z.number().int().min(1).max(10_000).nullable().optional(),
  })
  .openapi('UpdateControlsDto') satisfies z.ZodType<UpdateControlsDto>;
