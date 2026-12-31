import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { currentUser } from '../../common/http/request';
import { route } from '../../common/http/route';
import { createAdjustmentSchema } from './dto/create-adjustment.dto';
import { createRefundSchema } from './dto/create-refund.dto';
import { financeService } from './finance.service';

/** BE-1 — refunds (UC-16) and adjustments. */
export const financeRouter = Router();
const tag = 'admin: finance';
const roles = PERMISSIONS.FINANCE;

/** FR-RFD-01: {studentId, amountCredits, method, note} — payout happens outside the system. */
route(financeRouter, {
  method: 'post',
  path: '/admin/refunds',
  name: 'refund',
  tag,
  roles,
  audit: { action: 'REFUND_CREATED', entity: 'Refund' },
  body: createRefundSchema,
  handler: (req) => financeService.refund(currentUser(req).id, req.body),
});

/** FR-RFD-01 */
route(financeRouter, {
  method: 'get',
  path: '/admin/refunds',
  name: 'refunds',
  tag,
  roles,
  handler: () => financeService.listRefunds(),
});

/** FR-RFD-02, FR-WAL-04, FR-NOT-02, BR-10: {studentId, amountCredits (±), reason} */
route(financeRouter, {
  method: 'post',
  path: '/admin/adjustments',
  name: 'adjust',
  tag,
  roles,
  audit: { action: 'ADJUSTMENT_CREATED', entity: 'LedgerEntry' },
  body: createAdjustmentSchema,
  handler: (req) => financeService.adjust(currentUser(req).id, req.body),
});

/** FR-RFD-02 */
route(financeRouter, {
  method: 'get',
  path: '/admin/adjustments',
  name: 'adjustments',
  tag,
  roles,
  handler: () => financeService.listAdjustments(),
});
