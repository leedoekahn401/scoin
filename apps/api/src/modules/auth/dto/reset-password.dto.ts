import { z } from '../../../common/zod';

export const resetPasswordSchema = z
  .object({
    token: z.string().min(1),
    password: z.string().min(8),
  })
  .openapi('ResetPasswordDto');
