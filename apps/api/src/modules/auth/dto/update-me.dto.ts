import { z } from '../../../common/zod';

export const emailPrefsSchema = z.object({
  TOPUP_PAID: z.boolean(),
  LOW_BALANCE: z.boolean(),
  NEW_REQUEST: z.boolean(),
  CARD_LOCKED: z.boolean(),
});

export const updateMeSchema = z
  .object({
    fullName: z.string().trim().min(1).max(100).optional(),
    phone: z.string().trim().optional(),
    emailPrefs: emailPrefsSchema.partial().optional(),
  })
  .openapi('UpdateMeDto');
