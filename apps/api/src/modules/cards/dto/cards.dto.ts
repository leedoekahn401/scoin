import { z } from '../../../common/zod';

export const printCardsQuery = z.object({
  studentIds: z
    .string()
    .trim()
    .min(1)
    .openapi({ description: 'Comma-separated student UUIDs to print' }),
});
export type PrintCardsQuery = z.infer<typeof printCardsQuery>;
