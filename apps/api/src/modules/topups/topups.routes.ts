import { PERMISSIONS, type TopUpEvent } from '@schoolcoin/types';
import { Router } from 'express';
import { currentUser, idParam } from '../../common/http/request';
import { route } from '../../common/http/route';
import { openSse } from '../../common/http/sse';
import { topUpEvents } from '../payments/payment-events';
import { cashTopUpSchema } from './dto/cash-topup.dto';
import { createTopUpSchema } from './dto/create-topup.dto';
import { topupsService } from './topups.service';

/** BE-1 — UC-04, UC-14 */
export const topupsRouter = Router();
const tag = 'topups';

/**
 * FR-TOP-01, FR-TOP-02, FR-TOP-09, FR-FAM-04: {studentId, amountCredits, creditRequestId?} → {id,
 * paymentCode, qrUrl, amountVnd, bank, account, holder, expiresAt}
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

/** FR-TOP-10, FR-FAM-04 */
route(topupsRouter, {
  method: 'get',
  path: '/parent/topups',
  name: 'recent',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  handler: (req) => topupsService.recent(currentUser(req).id),
});

/**
 * FR-TOP-02, FR-TOP-05, FR-FAM-04: the payment screen; the app also polls it when the event stream
 * is down.
 */
route(topupsRouter, {
  method: 'get',
  path: '/parent/topups/:id',
  name: 'get',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  handler: (req) => topupsService.get(currentUser(req).id, idParam(req)),
});

/**
 * FR-TOP-05, FR-FAM-04: SSE stream with one PAID or EXPIRED event, then the stream closes
 * (NFR-PERF-02).
 */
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

/** FR-TOP-11, FR-FAM-04 */
route(topupsRouter, {
  method: 'post',
  path: '/parent/topups/:id/cancel',
  name: 'cancel',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  status: 200,
  handler: (req) => topupsService.cancel(currentUser(req).id, idParam(req)),
});

/** FR-TOP-08, FR-NOT-03: {studentId, amountCredits, note} → receipt number. */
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

/** BR-06: top-ups flagged needsReview (amount mismatch). */
route(topupsRouter, {
  method: 'get',
  path: '/admin/topups/review',
  name: 'review',
  tag,
  roles: PERMISSIONS.FINANCE,
  handler: () => topupsService.review(),
});

/** BR-06 */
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
