import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { parsedQuery } from '../../common/http/request';
import { route } from '../../common/http/route';
import { auditService } from './audit.service';
import { searchAuditQuery } from './dto/audit.dto';

/** BE-4 — FR-AUD-01, FR-AUD-02: search and filter the audit log. */
export const auditRouter = Router();
const tag = 'admin: audit';
const roles = PERMISSIONS.SYSTEM;

/** Filter by actor, action, entity, and Vietnam calendar date range. */
route(auditRouter, {
  method: 'get',
  path: '/admin/audit-logs',
  name: 'search',
  tag,
  roles,
  query: searchAuditQuery,
  handler: (req) => auditService.search(parsedQuery(req, searchAuditQuery)),
});
