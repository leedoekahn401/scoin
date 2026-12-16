import { randomUUID } from 'node:crypto';
import { PERMISSIONS, ROLES, type Permission, type Role } from '@schoolcoin/types';
import request from 'supertest';
import { DEMO_PASSWORD } from '../prisma/seed/users.seed';
import { createApp } from '../src/app';
import { buildOpenApiDocument } from '../src/openapi';
import { prisma } from '../src/prisma';

/**
 * The permission matrix (SRS 4.12) written out per endpoint. It is kept apart from the route
 * files on purpose: a route that uses the wrong PERMISSIONS key fails here.
 */
const MATRIX: Record<string, Permission> = {
  'POST /api/v1/auth/change-password': 'SELF_PROFILE',
  'GET /api/v1/me': 'SELF_PROFILE',
  'PATCH /api/v1/me': 'SELF_PROFILE',

  'GET /api/v1/parent/children': 'OWN_CHILDREN',
  'GET /api/v1/parent/children/{studentId}': 'OWN_CHILDREN',
  'GET /api/v1/parent/children/{studentId}/transactions': 'OWN_CHILDREN',
  'PATCH /api/v1/parent/children/{studentId}/controls': 'OWN_CHILDREN',
  'POST /api/v1/parent/children/{studentId}/card/lock': 'OWN_CHILDREN',
  'POST /api/v1/parent/topups': 'OWN_CHILDREN',
  'GET /api/v1/parent/topups': 'OWN_CHILDREN',
  'GET /api/v1/parent/topups/{id}': 'OWN_CHILDREN',
  'GET /api/v1/parent/topups/{id}/events': 'OWN_CHILDREN',
  'POST /api/v1/parent/topups/{id}/cancel': 'OWN_CHILDREN',
  'GET /api/v1/parent/requests': 'OWN_CHILDREN',
  'POST /api/v1/parent/requests/{id}/approve': 'OWN_CHILDREN',
  'POST /api/v1/parent/requests/{id}/decline': 'OWN_CHILDREN',
  'GET /api/v1/notifications': 'OWN_CHILDREN',
  'PATCH /api/v1/notifications/{id}/read': 'OWN_CHILDREN',
  'POST /api/v1/notifications/read-all': 'OWN_CHILDREN',

  'GET /api/v1/pos/menu': 'POS_CHARGE',
  'POST /api/v1/pos/lookup': 'POS_CHARGE',
  'POST /api/v1/pos/orders': 'POS_CHARGE',
  'GET /api/v1/pos/orders': 'VOID_OWN_ORDER',
  'POST /api/v1/pos/orders/{id}/void': 'VOID_OWN_ORDER',

  'GET /api/v1/admin/menu/categories': 'MENU_AND_CASHIERS',
  'POST /api/v1/admin/menu/categories': 'MENU_AND_CASHIERS',
  'PATCH /api/v1/admin/menu/categories/{id}': 'MENU_AND_CASHIERS',
  'GET /api/v1/admin/menu/items': 'MENU_AND_CASHIERS',
  'POST /api/v1/admin/menu/items': 'MENU_AND_CASHIERS',
  'PATCH /api/v1/admin/menu/items/{id}': 'MENU_AND_CASHIERS',
  'POST /api/v1/admin/menu/items/{id}/sold-out': 'MENU_AND_CASHIERS',
  'DELETE /api/v1/admin/menu/items/{id}/sold-out': 'MENU_AND_CASHIERS',
  'GET /api/v1/admin/users': 'MENU_AND_CASHIERS',
  'POST /api/v1/admin/users': 'MENU_AND_CASHIERS',
  'PATCH /api/v1/admin/users/{id}': 'MENU_AND_CASHIERS',

  'GET /api/v1/admin/reports/sales': 'SALES_REPORTS',
  'GET /api/v1/admin/reports/dashboard': 'SALES_REPORTS',
  'GET /api/v1/admin/reports/topups': 'FINANCE_REPORTS',
  'GET /api/v1/admin/reports/balances': 'FINANCE_REPORTS',
  'GET /api/v1/admin/reports/reconciliation': 'FINANCE_REPORTS',

  'POST /api/v1/admin/topups/cash': 'FINANCE',
  'GET /api/v1/admin/topups/review': 'FINANCE',
  'POST /api/v1/admin/topups/{id}/reviewed': 'FINANCE',
  'POST /api/v1/admin/refunds': 'FINANCE',
  'GET /api/v1/admin/refunds': 'FINANCE',
  'POST /api/v1/admin/adjustments': 'FINANCE',
  'GET /api/v1/admin/adjustments': 'FINANCE',
  'GET /api/v1/admin/sepay-transactions': 'FINANCE',
  'POST /api/v1/admin/sepay-transactions/{id}/assign': 'FINANCE',
  'POST /api/v1/admin/sepay-transactions/{id}/ignore': 'FINANCE',

  'GET /api/v1/admin/students': 'FINANCE',
  'POST /api/v1/admin/students': 'STUDENTS',
  'POST /api/v1/admin/students/import': 'STUDENTS',
  'GET /api/v1/admin/students/{id}': 'FINANCE',
  'PATCH /api/v1/admin/students/{id}': 'STUDENTS',
  'GET /api/v1/admin/students/{id}/transactions': 'STUDENTS',
  'PUT /api/v1/admin/students/{id}/pin': 'STUDENTS',
  'POST /api/v1/admin/students/{id}/cards': 'STUDENTS',
  'POST /api/v1/admin/cards/{id}/lock': 'STUDENTS',
  'GET /api/v1/admin/cards/print': 'STUDENTS',
  'POST /api/v1/admin/parents': 'STUDENTS',
  'POST /api/v1/admin/students/{id}/parents': 'STUDENTS',
  'DELETE /api/v1/admin/students/{id}/parents/{parentId}': 'STUDENTS',

  'GET /api/v1/admin/settings': 'SYSTEM',
  'PUT /api/v1/admin/settings': 'SYSTEM',
  'GET /api/v1/admin/audit-logs': 'SYSTEM',
  'GET /api/v1/admin/kiosk-devices': 'SYSTEM',
  'POST /api/v1/admin/kiosk-devices': 'SYSTEM',
  'DELETE /api/v1/admin/kiosk-devices/{id}': 'SYSTEM',
};

/** One seeded user per role (prisma/seed/users.seed.ts). */
const SEEDED: Record<Role, string> = {
  ADMIN: 'admin@schoolcoin.local',
  ACCOUNTANT: 'accountant@schoolcoin.local',
  CAFE_MANAGER: 'manager@schoolcoin.local',
  CASHIER: 'cashier1',
  PARENT: 'parent.an@schoolcoin.local',
};

const denied = Object.entries(MATRIX).flatMap(([endpoint, permission]) =>
  ROLES.filter((role) => !(PERMISSIONS[permission] as readonly Role[]).includes(role)).map(
    (role) => [endpoint, role] as const,
  ),
);

// B11: each role gets 403 outside its column of the permission matrix (SRS 4.12).
describe('Permissions', () => {
  const app = createApp();
  const tokens = {} as Record<Role, string>;

  beforeAll(async () => {
    for (const role of ROLES) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ identifier: SEEDED[role], password: DEMO_PASSWORD })
        .expect(200);
      tokens[role] = res.body.accessToken;
    }
  });

  afterAll(() => prisma.$disconnect());

  it('rejects unauthenticated calls to protected routes with 401 (US-AUTH-01-AC4)', async () => {
    await request(app).get('/api/v1/parent/children').expect(401);
    await request(app).get('/api/v1/admin/students').expect(401);
  });

  it('rejects the SePay webhook without the API key with 401 (US-SYS-01-AC1)', async () => {
    await request(app).post('/api/v1/webhooks/sepay').send({}).expect(401);
  });

  it('lists every JWT-protected endpoint in the matrix (NFR-SEC-04-AC1)', () => {
    const { paths } = buildOpenApiDocument();
    const protectedEndpoints = Object.entries(paths ?? {}).flatMap(([path, ops]) =>
      Object.entries(ops as Record<string, { security?: Record<string, unknown>[] }>)
        .filter(([, op]) => op.security?.some((s) => 'bearer' in s))
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );
    expect(protectedEndpoints.sort()).toEqual(Object.keys(MATRIX).sort());
  });

  it.each(denied)('%s → 403 for %s (US-AUTH-01-AC4, NFR-SEC-04-AC1)', async (endpoint, role) => {
    const [method, path] = endpoint.split(' ') as [string, string];
    const url = path.replace(/\{\w+\}/g, () => randomUUID());
    const res = await request(app)
      [method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete'](url)
      .set('Authorization', `Bearer ${tokens[role]}`)
      .send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});
