import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { Audited } from '../../common/http/audited';
import { currentUser, idParam } from '../../common/http/request';
import { route } from '../../common/http/route';
import { createOrderSchema } from './dto/create-order.dto';
import { lookupSchema } from './dto/lookup.dto';
import { voidOrderSchema } from './dto/void-order.dto';
import { posService } from './pos.service';

/** BE-2 — UC-08, UC-09 */
export const posRouter = Router();
const tag = 'pos';

/** FR-POS-01: categories with available items. */
route(posRouter, {
  method: 'get',
  path: '/pos/menu',
  name: 'menu',
  tag,
  roles: PERMISSIONS.POS_CHARGE,
  handler: () => posService.menu(),
});

/**
 * FR-POS-04, FR-POS-06: {cardCode} → studentId, fullName, className, photoUrl, balance,
 * remainingToday, pinThreshold.
 */
route(posRouter, {
  method: 'post',
  path: '/pos/lookup',
  name: 'lookup',
  tag,
  roles: PERMISSIONS.POS_CHARGE,
  status: 200,
  body: lookupSchema,
  handler: (req) => posService.lookup(req.body.cardCode),
});

/**
 * FR-POS-05, FR-POS-06, FR-MENU-02, FR-CTL-03, FR-NOT-02, FR-NOT-03, FR-AUD-01: 201 order, or 422
 * with CARD_INACTIVE, PIN_REQUIRED, PIN_INVALID, PIN_LOCKED, INSUFFICIENT_BALANCE,
 * DAILY_LIMIT_REACHED or ITEM_UNAVAILABLE.
 */
route(posRouter, {
  method: 'post',
  path: '/pos/orders',
  name: 'charge',
  tag,
  roles: PERMISSIONS.POS_CHARGE,
  body: createOrderSchema,
  handler: (req) => posService.charge(currentUser(req).id, req.body, req.ip),
});

/** FR-POS-08: today's orders, own for a cashier, all for a manager or admin. */
route(posRouter, {
  method: 'get',
  path: '/pos/orders',
  name: 'today',
  tag,
  roles: PERMISSIONS.VOID_OWN_ORDER,
  handler: (req) => posService.today(currentUser(req)),
});

/** FR-POS-07, FR-WAL-04, BR-10: {reason} — same day only; cashiers only their own orders. */
route(posRouter, {
  method: 'post',
  path: '/pos/orders/:id/void',
  name: 'void',
  tag,
  roles: PERMISSIONS.VOID_OWN_ORDER,
  status: 200,
  body: voidOrderSchema,
  audit: { action: 'order.void', entity: 'Order' },
  handler: async (req) => {
    const order = await posService.void(currentUser(req), idParam(req), req.body.reason);
    // void() accepts only a COMPLETED order, so this is how it looked before.
    const before = { status: 'COMPLETED', voidedAt: null, voidedById: null, voidReason: null };
    return new Audited(order, { ...order, ...before });
  },
});
