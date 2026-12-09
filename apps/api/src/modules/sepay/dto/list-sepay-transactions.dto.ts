import { SepayTxStatus } from '@schoolcoin/types';
import { dateRangeQuery, pageQuery } from '../../../common/http/query';
import { z } from '../../../common/zod';

/** ?status&from&to&page&pageSize (FR-TOP-06). */
export const listSepayTransactionsQuery = z.object({
  ...pageQuery.shape,
  ...dateRangeQuery.shape,
  status: z.enum(SepayTxStatus).optional(),
});
export type ListSepayTransactionsQuery = z.infer<typeof listSepayTransactionsQuery>;
