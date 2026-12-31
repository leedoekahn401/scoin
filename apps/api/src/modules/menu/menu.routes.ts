import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { idParam, parsedQuery } from '../../common/http/request';
import { route } from '../../common/http/route';
import {
  createCategorySchema,
  createMenuItemSchema,
  listMenuItemsQuery,
  updateCategorySchema,
  updateMenuItemSchema,
} from './dto/menu.dto';
import { menuService } from './menu.service';

/** BE-4 — UC-12 */
export const menuRouter = Router();
const tag = 'admin: menu';
const roles = PERMISSIONS.MENU_AND_CASHIERS;

/** FR-MENU-01 */
route(menuRouter, {
  method: 'get',
  path: '/admin/menu/categories',
  name: 'categories',
  tag,
  roles,
  handler: () => menuService.listCategories(),
});

/** FR-MENU-01 */
route(menuRouter, {
  method: 'post',
  path: '/admin/menu/categories',
  name: 'createCategory',
  tag,
  roles,
  body: createCategorySchema,
  audit: { action: 'MENU_CATEGORY_CREATED', entity: 'MenuCategory' },
  handler: (req) => menuService.createCategory(req.body),
});

/** FR-MENU-01 */
route(menuRouter, {
  method: 'patch',
  path: '/admin/menu/categories/:id',
  name: 'updateCategory',
  tag,
  roles,
  body: updateCategorySchema,
  audit: { action: 'MENU_CATEGORY_UPDATED', entity: 'MenuCategory' },
  handler: (req) => menuService.updateCategory(idParam(req), req.body),
});

/** FR-MENU-01 */
route(menuRouter, {
  method: 'get',
  path: '/admin/menu/items',
  name: 'items',
  tag,
  roles,
  query: listMenuItemsQuery,
  handler: (req) => menuService.listItems(parsedQuery(req, listMenuItemsQuery)),
});

/** FR-MENU-01 */
route(menuRouter, {
  method: 'post',
  path: '/admin/menu/items',
  name: 'createItem',
  tag,
  roles,
  body: createMenuItemSchema,
  audit: { action: 'MENU_ITEM_CREATED', entity: 'MenuItem' },
  handler: (req) => menuService.createItem(req.body),
});

/** FR-MENU-01, FR-MENU-02: price changes apply to new orders only. */
route(menuRouter, {
  method: 'patch',
  path: '/admin/menu/items/:id',
  name: 'updateItem',
  tag,
  roles,
  body: updateMenuItemSchema,
  audit: { action: 'MENU_ITEM_UPDATED', entity: 'MenuItem' },
  handler: (req) => menuService.updateItem(idParam(req), req.body),
});

/** FR-MENU-03: sold out for today only (VN calendar day). */
route(menuRouter, {
  method: 'post',
  path: '/admin/menu/items/:id/sold-out',
  name: 'soldOut',
  tag,
  roles,
  status: 200,
  handler: (req) => menuService.setSoldOut(idParam(req), true),
});

/** FR-MENU-03: clear sold-out status for today (docs/frontend/API-NOTES.md). */
route(menuRouter, {
  method: 'delete',
  path: '/admin/menu/items/:id/sold-out',
  name: 'clearSoldOut',
  tag,
  roles,
  status: 200,
  handler: (req) => menuService.setSoldOut(idParam(req), false),
});
