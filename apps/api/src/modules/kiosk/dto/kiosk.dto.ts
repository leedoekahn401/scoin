import type { CreateKioskDeviceDto, KioskSignInDto } from '@schoolcoin/types';
import { z } from '../../../common/zod';

const cardCode = z.string().trim().min(1).openapi({ description: 'Scanned card code' });

export const identifyCardSchema = z.object({ cardCode }).openapi('KioskIdentifyDto');

export const kioskSignInSchema = z
  .object({
    cardCode,
    pin: z.string().regex(/^\d{4}$/),
  })
  .openapi('KioskSignInDto') satisfies z.ZodType<KioskSignInDto>;

export const createKioskDeviceSchema = z
  .object({ name: z.string().trim().min(1).max(100) })
  .openapi('CreateKioskDeviceDto') satisfies z.ZodType<CreateKioskDeviceDto>;
