import { PERMISSIONS, RULES } from '@schoolcoin/types';
import { Router } from 'express';
import { sepayApiKey } from '../../common/http/guards';
import { currentUser, param, parsedQuery } from '../../common/http/request';
import { route } from '../../common/http/route';
import { paymentsService } from '../payments/payments.service';
import { listSepayTransactionsQuery } from './dto/list-sepay-transactions.dto';
import { assignPaymentSchema, ignorePaymentSchema } from './dto/resolve-payment.dto';
import { sepayWebhookSchema } from './dto/sepay-webhook.dto';
import { sepayService } from './sepay.service';

/** BE-1 — UC-15, UC-23 */
export const sepayRouter = Router();
const tag = 'sepay';
const roles = PERMISSIONS.FINANCE;

/**
 * FR-TOP-03, FR-TOP-04, FR-TOP-06, FR-TOP-09, FR-TOP-11, FR-NOT-03: SePay retries until it gets
 * 200/201 with exactly {"success": true} (B6).
 */
route(sepayRouter, {
  method: 'post',
  path: '/webhooks/sepay',
  name: 'receive',
  tag,
  hidden: true,
  public: true,
  guards: [sepayApiKey],
  throttle: RULES.RATE_LIMIT_WEBHOOK,
  body: sepayWebhookSchema,
  status: 200,
  handler: async (req) => {
    await sepayService.handleWebhook(req.body);
    return { success: true };
  },
});

/** FR-TOP-06: ?status=UNMATCHED&from&to */
route(sepayRouter, {
  method: 'get',
  path: '/admin/sepay-transactions',
  name: 'list',
  tag,
  roles,
  query: listSepayTransactionsQuery,
  handler: (req) => paymentsService.list(parsedQuery(req, listSepayTransactionsQuery)),
});

/**
 * FR-TOP-07, FR-NOT-03: {studentId, note?} — credits the wallet with TOPUP_SEPAY, status RESOLVED.
 */
route(sepayRouter, {
  method: 'post',
  path: '/admin/sepay-transactions/:id/assign',
  name: 'assign',
  tag,
  roles,
  audit: { action: 'SEPAY_TX_ASSIGNED', entity: 'SepayTransaction' },
  status: 200,
  body: assignPaymentSchema,
  handler: (req) => paymentsService.assign(currentUser(req).id, param(req), req.body),
});

/** FR-TOP-07: {reason} */
route(sepayRouter, {
  method: 'post',
  path: '/admin/sepay-transactions/:id/ignore',
  name: 'ignore',
  tag,
  roles,
  audit: { action: 'SEPAY_TX_IGNORED', entity: 'SepayTransaction' },
  status: 200,
  body: ignorePaymentSchema,
  handler: (req) => paymentsService.ignore(currentUser(req).id, param(req), req.body),
});
