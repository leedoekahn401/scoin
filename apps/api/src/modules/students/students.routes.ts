import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { pageQuery } from '../../common/http/query';
import { currentUser, idParam, parsedQuery } from '../../common/http/request';
import { route } from '../../common/http/route';
import {
  childTransactionsQuery,
  createStudentSchema,
  importStudentsSchema,
  listStudentsQuery,
  setPinSchema,
  updateStudentSchema,
} from './dto/students.dto';
import { studentsService } from './students.service';

/** BE-4 (admin: FR-ADM-01, FR-ADM-03) and BE-3 (parent: FR-FAM-04, UC-03). */
export const studentsRouter = Router();
const tag = 'students';

// ---- parent (FR-FAM-04: only linked children)

/** Linked children with balance. */
route(studentsRouter, {
  method: 'get',
  path: '/parent/children',
  name: 'myChildren',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  handler: (req) => studentsService.listChildren(currentUser(req).id),
});

/** Balance, today's spending, controls, card status. */
route(studentsRouter, {
  method: 'get',
  path: '/parent/children/:studentId',
  name: 'child',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  handler: (req) => studentsService.getChild(currentUser(req).id, idParam(req, 'studentId')),
});

/** ?from&to&type&page — ledger with order items. */
route(studentsRouter, {
  method: 'get',
  path: '/parent/children/:studentId/transactions',
  name: 'transactions',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  query: childTransactionsQuery,
  handler: (req) =>
    studentsService.childTransactions(
      currentUser(req).id,
      idParam(req, 'studentId'),
      parsedQuery(req, childTransactionsQuery),
    ),
});

// ---- admin

route(studentsRouter, {
  method: 'get',
  path: '/admin/students',
  name: 'list',
  tag,
  // Read-only lookup is also open to finance: cash top-ups, refunds and adjustments pick a student.
  roles: PERMISSIONS.FINANCE,
  query: listStudentsQuery,
  handler: (req) => studentsService.listAdmin(parsedQuery(req, listStudentsQuery)),
});

/** Creates the student and a 0-credit wallet (FR-WAL-01). */
route(studentsRouter, {
  method: 'post',
  path: '/admin/students',
  name: 'create',
  tag,
  roles: PERMISSIONS.STUDENTS,
  body: createStudentSchema,
  audit: { action: 'STUDENT_CREATED', entity: 'Student' },
  handler: (req) => studentsService.create(req.body),
});

/** CSV upload (student code, full name, class, optional photo); per-row result. */
route(studentsRouter, {
  method: 'post',
  path: '/admin/students/import',
  name: 'import',
  tag,
  roles: PERMISSIONS.STUDENTS,
  body: importStudentsSchema,
  audit: { action: 'STUDENTS_IMPORTED', entity: 'Student' },
  handler: (req) => studentsService.importCsv(req.body.csv),
});

route(studentsRouter, {
  method: 'get',
  path: '/admin/students/:id',
  name: 'get',
  tag,
  // Read-only lookup is also open to finance: cash top-ups, refunds and adjustments pick a student.
  roles: PERMISSIONS.FINANCE,
  handler: (req) => studentsService.getAdmin(idParam(req)),
});

/** Wallet history on the admin student detail page (docs/frontend/API-NOTES.md). */
route(studentsRouter, {
  method: 'get',
  path: '/admin/students/:id/transactions',
  name: 'adminTransactions',
  tag,
  roles: PERMISSIONS.STUDENTS,
  query: pageQuery,
  handler: (req) => studentsService.adminTransactions(idParam(req), parsedQuery(req, pageQuery)),
});

/** Edit or deactivate; deactivation needs a 0 balance (BR-14). */
route(studentsRouter, {
  method: 'patch',
  path: '/admin/students/:id',
  name: 'update',
  tag,
  roles: PERMISSIONS.STUDENTS,
  body: updateStudentSchema,
  audit: { action: 'STUDENT_UPDATED', entity: 'Student' },
  handler: (req) => studentsService.update(idParam(req), req.body),
});

route(studentsRouter, {
  method: 'put',
  path: '/admin/students/:id/pin',
  name: 'setPin',
  tag,
  roles: PERMISSIONS.STUDENTS,
  body: setPinSchema,
  status: 204,
  audit: { action: 'PIN_SET', entity: 'Student' },
  handler: (req) => studentsService.setPin(idParam(req), req.body.pin),
});
