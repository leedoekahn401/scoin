import { dateRangeQuery, pageQuery } from '../../../common/http/query';
import { z } from '../../../common/zod';

/** GET /admin/audit-logs (FR-AUD-02). */
export const searchAuditQuery = z.object({
  ...pageQuery.shape,
  ...dateRangeQuery.shape,
  actorId: z.guid().optional(),
  action: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .openapi({ description: 'Action prefix or comma-separated prefixes (case-insensitive)' }),
  entity: z.string().trim().min(1).max(60).optional(),
});

export type SearchAuditQuery = z.infer<typeof searchAuditQuery>;
