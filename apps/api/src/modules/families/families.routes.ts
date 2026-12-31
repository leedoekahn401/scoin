import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { idParam } from '../../common/http/request';
import { route } from '../../common/http/route';
import { createParentSchema, linkParentSchema } from './dto/families.dto';
import { familiesService } from './families.service';

/** BE-4 — FR-FAM-01, FR-FAM-03, FR-FAM-05 (SRS v1.1: preset parent accounts, no invite codes). */
export const familiesRouter = Router();
const tag = 'families';

/**
 * FR-FAM-01, FR-FAM-03, FR-AUTH-02: create a preset parent account, link students, and email a
 * 12-hour password setup link.
 */
route(familiesRouter, {
  method: 'post',
  path: '/admin/parents',
  name: 'createParent',
  tag,
  roles: PERMISSIONS.STUDENTS,
  body: createParentSchema,
  audit: { action: 'PARENT_CREATED', entity: 'User' },
  handler: (req) => familiesService.createParent(req.body),
});

/**
 * FR-FAM-01, FR-FAM-03: link an existing parent account to a student; at most two parents per
 * student.
 */
route(familiesRouter, {
  method: 'post',
  path: '/admin/students/:id/parents',
  name: 'linkParent',
  tag,
  roles: PERMISSIONS.STUDENTS,
  body: linkParentSchema,
  audit: { action: 'PARENT_LINKED', entity: 'Student' },
  handler: (req) => familiesService.linkParent(idParam(req), req.body.parentId),
});

/** FR-FAM-05: unlink a parent from a student. */
route(familiesRouter, {
  method: 'delete',
  path: '/admin/students/:id/parents/:parentId',
  name: 'unlink',
  tag,
  roles: PERMISSIONS.STUDENTS,
  status: 204,
  audit: { action: 'PARENT_UNLINKED', entity: 'Student' },
  handler: (req) => familiesService.unlinkParent(idParam(req), idParam(req, 'parentId')),
});
