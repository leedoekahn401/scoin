import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { currentUser, idParam } from '../../common/http/request';
import { route } from '../../common/http/route';
import { controlsService } from './controls.service';
import { updateControlsSchema } from './dto/update-controls.dto';

/** BE-3 — FR-CTL-01…03 */
export const controlsRouter = Router();

/** {dailyLimitCredits, lowBalanceThreshold}; null turns a control off. */
route(controlsRouter, {
  method: 'patch',
  path: '/parent/children/:studentId/controls',
  name: 'update',
  tag: 'parent: controls',
  roles: PERMISSIONS.OWN_CHILDREN,
  body: updateControlsSchema,
  handler: (req) =>
    controlsService.update(currentUser(req).id, idParam(req, 'studentId'), req.body),
});
