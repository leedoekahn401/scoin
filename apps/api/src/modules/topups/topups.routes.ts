import { PERMISSIONS, type TopUpEvent } from '@schoolcoin/types';
import { Router } from 'express';
import { currentUser, idParam } from '../../common/http/request';
import { route } from '../../common/http/route';
import { openSse } from '../../common/http/sse';
import { topUpEvents } from '../payments/payment-events';
import { cashTopUpSchema } from './dto/cash-topup.dto';
import { createTopUpSchema } from './dto/create-topup.dto';
import { topupsService } from './topups.service';

/** BE-1 — FR-TOP-01, 02, 05, 08, 09, 10; BR-06; UC-04, UC-14 */
export const topupsRouter = Router();
const tag = 'topups';

/**
 * {studentId, amountCredits, creditRequestId?} →
 * {id, paymentCode, qrUrl, amountVnd, bank, account, holder, expiresAt}
 */
route(topupsRouter, {
  method: 'post',
  path: '/parent/topups',
  name: 'create',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  body: createTopUpSchema,
  handler: (req) => topupsService.create(currentUser(req).id, req.body),
});

route(topupsRouter, {
  method: 'get',
  path: '/parent/topups',
  name: 'recent',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  handler: (req) => topupsService.recent(currentUser(req).id),
});

route(topupsRouter, {
  method: 'get',
  path: '/parent/topups/:id',
  name: 'get',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  handler: (req) => topupsService.get(currentUser(req).id, idParam(req)),
});

/** SSE stream: one PAID or EXPIRED event, then the stream closes (FR-TOP-05, NFR-PERF-02). */
route(topupsRouter, {
  method: 'get',
  path: '/parent/topups/:id/events',
  name: 'events',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  handler: async (req, res) => {
    const id = idParam(req);
    await topupsService.get(currentUser(req).id, id); // may 403/404: before the stream

    const stream = openSse(res);
    const finish = (event: TopUpEvent) => {
      if (event.topUpId !== id) return;
      stream.send(event.type, event);
      stream.close();
    };
    topUpEvents.on('event', finish);
    stream.onClose(() => topUpEvents.off('event', finish));
    // Listen first, then look: a top-up settled before the stream opened still gets its event.
    const settled = await topupsService.finalEvent(id);
    if (settled) finish(settled);
  },
});

route(topupsRouter, {
  method: 'post',
  path: '/parent/topups/:id/cancel',
  name: 'cancel',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  status: 200,
  handler: (req) => topupsService.cancel(currentUser(req).id, idParam(req)),
});

/** {studentId, amountCredits, note} → receipt number (FR-TOP-08). */
route(topupsRouter, {
  method: 'post',
  path: '/admin/topups/cash',
  name: 'cash',
  tag,
  roles: PERMISSIONS.FINANCE,
  audit: { action: 'CASH_TOPUP_CREATED', entity: 'TopUp' },
  body: cashTopUpSchema,
  handler: (req) => topupsService.cash(currentUser(req).id, req.body),
});

/** Top-ups flagged needsReview (amount mismatch, BR-06). */
route(topupsRouter, {
  method: 'get',
  path: '/admin/topups/review',
  name: 'review',
  tag,
  roles: PERMISSIONS.FINANCE,
  handler: () => topupsService.review(),
});

route(topupsRouter, {
  method: 'post',
  path: '/admin/topups/:id/reviewed',
  name: 'markReviewed',
  tag,
  roles: PERMISSIONS.FINANCE,
  status: 200,
  audit: { action: 'TOPUP_REVIEWED', entity: 'TopUp' },
  handler: (req) => topupsService.markReviewed(idParam(req)),
});
