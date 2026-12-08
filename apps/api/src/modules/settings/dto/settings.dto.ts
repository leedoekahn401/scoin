import { z } from '../../../common/zod';

const schoolBankSchema = z.object({
  bankName: z.string().trim().min(1).max(50),
  accountNumber: z.string().trim().min(1).max(30),
  accountHolder: z.string().trim().min(1).max(100),
});

/** PUT /admin/settings (FR-ADM-05). */
export const updateSettingsSchema = z
  .object({
    pinThresholdCredits: z.number().int().min(0).max(10_000),
    topUpMinCredits: z.number().int().min(1).max(100_000),
    topUpMaxCredits: z.number().int().min(1).max(100_000),
    topUpExpiryMinutes: z.number().int().min(5).max(1440),
    bank: schoolBankSchema,
  })
  .openapi('UpdateSettingsDto');

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
