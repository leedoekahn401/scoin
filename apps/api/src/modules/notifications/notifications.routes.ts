import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { currentUser, idParam } from '../../common/http/request';
import { route } from '../../common/http/route';
import { notificationsService } from './notifications.service';

/** BE-4 — FR-NOT-01 */
export const notificationsRouter = Router();
const tag = 'notifications';
const roles = PERMISSIONS.OWN_CHILDREN;

/** FR-NOT-01: list with unread count. */
route(notificationsRouter, {
  method: 'get',
  path: '/notifications',
  name: 'list',
  tag,
  roles,
  handler: (req) => notificationsService.list(currentUser(req).id),
});

/** FR-NOT-01 */
route(notificationsRouter, {
  method: 'patch',
  path: '/notifications/:id/read',
  name: 'markRead',
  tag,
  roles,
  status: 204,
  handler: (req) => notificationsService.markRead(currentUser(req).id, idParam(req)),
});

/** FR-NOT-01 */
route(notificationsRouter, {
  method: 'post',
  path: '/notifications/read-all',
  name: 'markAllRead',
  tag,
  roles,
  status: 204,
  handler: (req) => notificationsService.markAllRead(currentUser(req).id),
});
