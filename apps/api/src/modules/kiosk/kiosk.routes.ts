import { PERMISSIONS, RULES } from '@schoolcoin/types';
import { Router } from 'express';
import { kioskDevice, kioskStudentRoute } from '../../common/http/guards';
import { idParam } from '../../common/http/request';
import { rateLimit } from '../../common/http/rate-limit';
import { route } from '../../common/http/route';
import { createKioskDeviceSchema, identifyCardSchema, kioskSignInSchema } from './dto/kiosk.dto';
import { kioskService } from './kiosk.service';

/** BE-2 — FR-KIO-01…06, FR-ADM-06, UC-10 */
export const kioskRouter = Router();
const tag = 'kiosk';

/** {cardCode} → name, class, photo, PIN state; greets the student before the PIN pad. */
route(kioskRouter, {
  method: 'post',
  path: '/kiosk/cards/identify',
  name: 'identify',
  tag,
  public: true,
  guards: [kioskDevice],
  security: ['kiosk-device'],
  status: 200,
  body: identifyCardSchema,
  handler: (req) => kioskService.identify(req.body.cardCode),
});

/**
 * {cardCode, pin} → session token; expires 2 minutes after last activity.
 * 422 with CARD_INACTIVE, PIN_NOT_SET, PIN_INVALID or PIN_LOCKED. Limited per kiosk, not per IP:
 * all kiosks of the school share one address.
 */
route(kioskRouter, {
  method: 'post',
  path: '/kiosk/sessions',
  name: 'signIn',
  tag,
  public: true,
  guards: [
    kioskDevice,
    rateLimit(RULES.RATE_LIMIT_KIOSK_PIN, { key: (req) => req.kioskDeviceId, failuresOnly: true }),
  ],
  security: ['kiosk-device'],
  body: kioskSignInSchema,
  handler: (req) => kioskService.signIn(req.kioskDeviceId!, req.body),
});

/** Balance, today's spending, daily limit, last 10 transactions, requests from 7 days. */
route(kioskRouter, {
  method: 'get',
  path: '/kiosk/me',
  name: 'me',
  tag,
  ...kioskStudentRoute,
  handler: (req) => kioskService.me(req.kioskStudentId!),
});

route(kioskRouter, {
  method: 'delete',
  path: '/kiosk/sessions/current',
  name: 'signOut',
  tag,
  ...kioskStudentRoute,
  status: 204,
  handler: (req) => kioskService.signOut(req.kioskSessionId!),
});

route(kioskRouter, {
  method: 'get',
  path: '/admin/kiosk-devices',
  name: 'devices',
  tag,
  roles: PERMISSIONS.SYSTEM,
  handler: () => kioskService.devices(),
});

/** Returns the device key once; only its hash is stored. */
route(kioskRouter, {
  method: 'post',
  path: '/admin/kiosk-devices',
  name: 'register',
  tag,
  roles: PERMISSIONS.SYSTEM,
  body: createKioskDeviceSchema,
  audit: { action: 'KIOSK_REGISTERED', entity: 'KioskDevice', omit: ['deviceKey'] },
  handler: (req) => kioskService.register(req.body.name),
});

route(kioskRouter, {
  method: 'delete',
  path: '/admin/kiosk-devices/:id',
  name: 'revoke',
  tag,
  roles: PERMISSIONS.SYSTEM,
  audit: { action: 'KIOSK_REVOKED', entity: 'KioskDevice' },
  status: 204,
  handler: (req) => kioskService.revoke(idParam(req)),
});
