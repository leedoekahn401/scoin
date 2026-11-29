import { z } from '../../../common/zod';

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8),
  })
  .openapi('ChangePasswordDto');
