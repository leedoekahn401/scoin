import { PERMISSIONS } from '@schoolcoin/types';
import { Router } from 'express';
import { dateRangeQuery } from '../../common/http/query';
import { parsedQuery } from '../../common/http/request';
import { CsvResponse, route } from '../../common/http/route';
import { z } from '../../common/zod';
import {
  balancesCsv,
  reconciliationCsv,
  reportsService,
  salesCsv,
  topUpsCsv,
} from './reports.service';

/** BE-3 — UC-17: admin reports and dashboard. */
export const reportsRouter = Router();
const tag = 'admin: reports';

const reportQuery = z.object({
  ...dateRangeQuery.shape,
  format: z.enum(['json', 'csv']).optional(),
});
const balancesQuery = reportQuery.pick({ format: true });

async function salesResponse(query: z.infer<typeof reportQuery>) {
  const report = await reportsService.sales(query);
  return query.format === 'csv' ? new CsvResponse(salesCsv(report.byDay)) : report;
}

async function topUpsResponse(query: z.infer<typeof reportQuery>) {
  const report = await reportsService.topUps(query);
  return query.format === 'csv' ? new CsvResponse(topUpsCsv(report.byDay)) : report;
}

async function balancesResponse(query: z.infer<typeof balancesQuery>) {
  const report = await reportsService.balances();
  return query.format === 'csv' ? new CsvResponse(balancesCsv(report.byClass)) : report;
}

async function reconciliationResponse(query: z.infer<typeof reportQuery>) {
  const report = await reportsService.reconciliation(query);
  return query.format === 'csv' ? new CsvResponse(reconciliationCsv(report)) : report;
}

/** FR-RPT-01 */
route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/sales',
  name: 'sales',
  tag,
  roles: PERMISSIONS.SALES_REPORTS,
  query: reportQuery,
  csv: true,
  handler: (req) => salesResponse(parsedQuery(req, reportQuery)),
});

/** FR-RPT-02 */
route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/topups',
  name: 'topups',
  tag,
  roles: PERMISSIONS.FINANCE_REPORTS,
  query: reportQuery,
  csv: true,
  handler: (req) => topUpsResponse(parsedQuery(req, reportQuery)),
});

/** FR-RPT-03 */
route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/balances',
  name: 'balances',
  tag,
  roles: PERMISSIONS.FINANCE_REPORTS,
  query: balancesQuery,
  csv: true,
  handler: (req) => balancesResponse(parsedQuery(req, balancesQuery)),
});

/** FR-RPT-04 */
route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/reconciliation',
  name: 'reconciliation',
  tag,
  roles: PERMISSIONS.FINANCE_REPORTS,
  query: reportQuery,
  csv: true,
  handler: (req) => reconciliationResponse(parsedQuery(req, reportQuery)),
});

/** FR-RPT-05: today's sales, today's top-ups, unmatched payments waiting, outstanding balance. */
route(reportsRouter, {
  method: 'get',
  path: '/admin/reports/dashboard',
  name: 'dashboard',
  tag,
  roles: PERMISSIONS.SALES_REPORTS,
  handler: () => reportsService.dashboard(),
});
