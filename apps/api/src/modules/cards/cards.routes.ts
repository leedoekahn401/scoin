import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { currentUser, idParam, parsedQuery } from '../../common/http/request';
import { route } from '../../common/http/route';
import { notImplemented } from '../../common/utils/todo';
import { cardsService } from './cards.service';
import { printCardsQuery } from './dto/cards.dto';

/** BE-4 (admin: FR-ADM-02) and BE-3 (parent: FR-CTL-04, UC-07). */
export const cardsRouter = Router();
const tag = 'cards';

/** Locks the child's active card immediately. */
route(cardsRouter, {
  method: 'post',
  path: '/parent/children/:studentId/card/lock',
  name: 'lockByParent',
  tag,
  roles: PERMISSIONS.OWN_CHILDREN,
  status: 200,
  handler: () => notImplemented('FR-CTL-04'),
});

/** Issues a new card; the previous active card becomes REPLACED (BR-12). */
route(cardsRouter, {
  method: 'post',
  path: '/admin/students/:id/cards',
  name: 'issue',
  tag,
  roles: PERMISSIONS.STUDENTS,
  audit: { action: 'CARD_ISSUED', entity: 'Card' },
  handler: (req) => cardsService.issue(idParam(req), currentUser(req).id),
});

route(cardsRouter, {
  method: 'post',
  path: '/admin/cards/:id/lock',
  name: 'lock',
  tag,
  roles: PERMISSIONS.STUDENTS,
  audit: { action: 'CARD_LOCKED', entity: 'Card' },
  status: 200,
  handler: (req) => cardsService.lockByAdmin(idParam(req)),
});

/** ?studentIds=… — data for the printable card sheet. */
route(cardsRouter, {
  method: 'get',
  path: '/admin/cards/print',
  name: 'print',
  tag,
  roles: PERMISSIONS.STUDENTS,
  query: printCardsQuery,
  handler: (req) => cardsService.print(parsedQuery(req, printCardsQuery).studentIds),
});
