import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { currentUser } from '../../common/http/request';
import { route } from '../../common/http/route';
import { updateSettingsSchema } from './dto/settings.dto';
import { settingsService } from './settings.service';

/** BE-4 — FR-ADM-05: PIN threshold, top-up min/max, top-up expiry, school bank details. */
export const settingsRouter = Router();
const tag = 'admin: settings';
const roles = PERMISSIONS.SYSTEM;

/**
 * FR-ADM-05, FR-TOP-01: public payment thresholds/limits for POS and Parent PWA
 * (docs/frontend/API-NOTES.md).
 */
route(settingsRouter, {
  method: 'get',
  path: '/settings/public',
  name: 'public',
  tag: 'settings',
  public: true,
  handler: () => settingsService.getPublic(),
});

/** FR-ADM-05 */
route(settingsRouter, {
  method: 'get',
  path: '/admin/settings',
  name: 'get',
  tag,
  roles,
  handler: () => settingsService.get(),
});

/** FR-ADM-05, FR-AUD-01 */
route(settingsRouter, {
  method: 'put',
  path: '/admin/settings',
  name: 'update',
  tag,
  roles,
  body: updateSettingsSchema,
  handler: (req) => settingsService.update(req.body, currentUser(req).id, req.ip),
});
