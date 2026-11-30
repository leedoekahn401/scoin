import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { kioskStudentRoute } from '../../common/http/guards';
import { currentUser, idParam, parsedQuery } from '../../common/http/request';
import { route } from '../../common/http/route';
import {
  approveRequestSchema,
  declineRequestSchema,
  kioskCreateRequestSchema,
  requestsQuery,
} from './dto/requests.dto';
import { requestsService } from './requests.service';

/** BE-2 — FR-REQ-01…04, FR-KIO-03, UC-11, UC-06 */
export const requestsRouter = Router();
const tag = 'requests';

/** Max 3 per day (BR-09); notifies every linked parent. 422 NO_PARENT_LINKED, REQUEST_LIMIT_REACHED. */
route(requestsRouter, {
  method: 'post',
  path: '/kiosk/requests',
  name: 'create',
  tag,
  ...kioskStudentRoute,
  body: kioskCreateRequestSchema,
  handler: (req) => requestsService.create(req.kioskStudentId!, req.body),
});

route(requestsRouter, {
  method: 'get',
  path: '/parent/requests',
  name: 'list',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  query: requestsQuery,
  handler: (req) => requestsService.list(currentUser(req).id, parsedQuery(req, requestsQuery)),
});

/** Creates and returns a top-up for the request amount (or a changed amount). 422 REQUEST_CLOSED. */
route(requestsRouter, {
  method: 'post',
  path: '/parent/requests/:id/approve',
  name: 'approve',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  body: approveRequestSchema,
  handler: (req) =>
    requestsService.approve(currentUser(req).id, idParam(req), req.body.amountCredits),
});

/** 422 REQUEST_CLOSED. */
route(requestsRouter, {
  method: 'post',
  path: '/parent/requests/:id/decline',
  name: 'decline',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  status: 200,
  body: declineRequestSchema,
  handler: (req) => requestsService.decline(currentUser(req).id, idParam(req), req.body),
});
