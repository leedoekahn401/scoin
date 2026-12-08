import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { dateRangeQuery } from '../../common/http/query';
import { parsedQuery } from '../../common/http/request';
import { CsvResponse, route } from '../../common/http/route';
import { notImplemented } from '../../common/utils/todo';
import { z } from '../../common/zod';
import { reportsService, salesCsv } from './reports.service';

/** BE-3 — admin reports and dashboard (FR-RPT-01…05). */
export const reportsRouter = Router();
const tag = 'admin: reports';

const salesQuery = z.object({
  ...dateRangeQuery.shape,
  format: z.enum(['json', 'csv']).optional(),
});

async function salesResponse(query: z.infer<typeof salesQuery>) {
  const report = await reportsService.sales(query);
  return query.format === 'csv' ? new CsvResponse(salesCsv(report.byDay)) : report;
}

route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/sales',
  name: 'sales',
  tag,
  roles: PERMISSIONS.SALES_REPORTS,
  query: salesQuery,
  csv: true,
  handler: (req) => salesResponse(parsedQuery(req, salesQuery)),
});

route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/topups',
  name: 'topups',
  tag,
  roles: PERMISSIONS.FINANCE_REPORTS,
  handler: () => notImplemented('FR-RPT-02'),
});

route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/balances',
  name: 'balances',
  tag,
  roles: PERMISSIONS.FINANCE_REPORTS,
  handler: () => notImplemented('FR-RPT-03'),
});

route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/reconciliation',
  name: 'reconciliation',
  tag,
  roles: PERMISSIONS.FINANCE_REPORTS,
  handler: () => notImplemented('FR-RPT-04'),
});

/** Today's sales, today's top-ups, unmatched payments waiting, outstanding balance. */
route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/dashboard',
  name: 'dashboard',
  tag,
  roles: PERMISSIONS.SALES_REPORTS,
  handler: () => notImplemented('FR-RPT-05'),
});
