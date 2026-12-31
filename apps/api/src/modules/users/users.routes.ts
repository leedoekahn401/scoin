import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { currentUser, idParam, parsedQuery } from '../../common/http/request';
import { route } from '../../common/http/route';
import { createUserSchema, listUsersQuery, updateUserSchema } from './dto/users.dto';
import { usersService } from './users.service';

/** BE-4 — FR-ADM-04. Managers may only list, create and deactivate cashiers (checked in the service). */
export const usersRouter = Router();
const tag = 'admin: users';
const roles = PERMISSIONS.MENU_AND_CASHIERS;

/** FR-ADM-04 */
route(usersRouter, {
  method: 'get',
  path: '/admin/users',
  name: 'list',
  tag,
  roles,
  query: listUsersQuery,
  handler: (req) => usersService.list(currentUser(req), parsedQuery(req, listUsersQuery)),
});

/** FR-ADM-04 */
route(usersRouter, {
  method: 'post',
  path: '/admin/users',
  name: 'create',
  tag,
  roles,
  body: createUserSchema,
  audit: { action: 'USER_CREATED', entity: 'User' },
  handler: (req) => usersService.create(currentUser(req), req.body),
});

/** FR-ADM-04 */
route(usersRouter, {
  method: 'patch',
  path: '/admin/users/:id',
  name: 'update',
  tag,
  roles,
  body: updateUserSchema,
  audit: { action: 'USER_UPDATED', entity: 'User' },
  handler: (req) => usersService.update(currentUser(req), idParam(req), req.body),
});
