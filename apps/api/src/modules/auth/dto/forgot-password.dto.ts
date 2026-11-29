import { z } from '../../../common/zod';

export const forgotPasswordSchema = z
  .object({
    email: z.string().trim().email(),
  })
  .openapi('ForgotPasswordDto');
