import {
  RULES,
  RequestStatus,
  type DeclineRequestDto,
  type KioskCreateRequestDto,
  type RequestsQuery,
} from '@schoolcoin/types';
import { z } from '../../../common/zod';

export const kioskCreateRequestSchema = z
  .object({
    // The OpenAPI generator documents only the first literal, so the enum is spelled out.
    amountCredits: z
      .literal(RULES.REQUEST_AMOUNTS)
      .openapi({ type: 'integer', enum: [...RULES.REQUEST_AMOUNTS] }),
    note: z.string().trim().max(RULES.REQUEST_NOTE_MAX).optional(),
  })
  .openapi('KioskCreateRequestDto') satisfies z.ZodType<KioskCreateRequestDto>;

export const requestsQuery = z.object({
  status: z.enum(RequestStatus).optional(),
}) satisfies z.ZodType<RequestsQuery>;

export const approveRequestSchema = z
  .object({
    amountCredits: z
      .number()
      .int()
      .optional()
      .openapi({ description: 'Defaults to the requested amount; the parent may change it' }),
  })
  .openapi('ApproveRequestDto');

export const declineRequestSchema = z
  .object({ reason: z.string().trim().max(200).optional() })
  .openapi('DeclineRequestDto') satisfies z.ZodType<DeclineRequestDto>;
