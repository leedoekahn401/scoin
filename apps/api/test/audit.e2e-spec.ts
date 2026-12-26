import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DEMO_PASSWORD } from '../prisma/seed/users.seed';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { mailService } from '../src/modules/notifications/mail.service';
import { posService } from '../src/modules/pos/pos.service';
import { prisma } from '../src/prisma';

// FR-AUD-01: every staff action that changes money, cards, PINs, users, prices or settings leaves
// one entry with who, what, before/after, when and IP.
describe('Audit trail of staff actions', () => {
  const app = createApp();
  let adminId: string;
  let token: string;
  let studentId: string;

  const call = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body: object = {}) =>
    request(app)
      [method](`/api/v1/admin/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect((res) => {
        if (res.status >= 300) throw new Error(`${path}: ${res.status} ${res.text}`);
      });

  /** Runs one action and returns the single entry it wrote. */
  async function audited(action: string, run: () => PromiseLike<request.Response>) {
    const last = await prisma.auditLog.findFirst({ orderBy: { id: 'desc' } });
    const { body } = await run();
    const entries = await prisma.auditLog.findMany({ where: { id: { gt: last?.id ?? 0 } } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ action, actorId: adminId, ip: expect.any(String) });
    return { entry: entries[0], body };
  }

  async function unmatchedTransfer() {
    const id = randomInt(2 ** 40);
    await request(app)
      .post('/api/v1/webhooks/sepay')
      .set('Authorization', `Apikey ${config.sepay.webhookKey}`)
      .send({
        id,
        gateway: 'MBBank',
        transactionDate: '2026-03-25 14:02:37',
        accountNumber: '0123499999',
        code: null,
        content: 'tien an',
        transferType: 'in',
        transferAmount: 20_000,
        accumulated: 0,
        referenceCode: `REF${id}`,
      })
      .expect(200);
    return id;
  }

  beforeAll(async () => {
    jest.spyOn(mailService, 'send').mockResolvedValue(undefined);
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin@schoolcoin.local', password: DEMO_PASSWORD })
      .expect(200);
    adminId = login.body.user.id;
    token = login.body.accessToken;
  });

  afterAll(() => prisma.$disconnect());

  it('records students, cards, PINs and parents, with the old value when one changes (US-ADM-08-AC1, US-ADM-08-AC2)', async () => {
    const created = await audited('STUDENT_CREATED', () =>
      call('post', 'students', {
        studentCode: `A${randomInt(1e8)}`,
        fullName: 'Học sinh nhật ký',
        className: '6A',
      }),
    );
    studentId = created.body.id;
    expect(created.entry.before).toBeNull();

    const edited = await audited('STUDENT_UPDATED', () =>
      call('patch', `students/${studentId}`, { className: '7B' }),
    );
    expect(edited.entry).toMatchObject({
      entityId: studentId,
      before: { ...created.body, className: '6A' },
      after: { ...created.body, className: '7B' },
    });

    const pin = await audited('PIN_SET', () =>
      call('put', `students/${studentId}/pin`, { pin: '4321' }),
    );
    expect(JSON.stringify([pin.entry.before, pin.entry.after])).not.toContain('4321');

    const card = await audited('CARD_ISSUED', () => call('post', `students/${studentId}/cards`));
    const locked = await audited('CARD_LOCKED', () => call('post', `cards/${card.body.id}/lock`));
    expect(locked.entry).toMatchObject({
      entityId: card.body.id,
      before: { status: 'ACTIVE' },
      after: { status: 'LOCKED' },
    });

    const parent = await audited('PARENT_CREATED', () =>
      call('post', 'parents', {
        fullName: 'Phụ huynh nhật ký',
        email: `audit-${randomUUID()}@example.test`,
        studentIds: [studentId],
      }),
    );
    const unlinked = await audited('PARENT_UNLINKED', () =>
      call('delete', `students/${studentId}/parents/${parent.body.id}`),
    );
    expect(unlinked.entry).toMatchObject({
      entityId: studentId,
      before: { parentId: parent.body.id },
      after: null,
    });
    await audited('PARENT_LINKED', () =>
      call('post', `students/${studentId}/parents`, { parentId: parent.body.id }),
    );
    await audited('STUDENTS_IMPORTED', () =>
      call('post', 'students/import', { csv: `A${randomInt(1e8)},Nhập CSV,6A` }),
    );
  });

  it('records the price of a menu item before and after (US-MGR-01-AC5, US-ADM-08-AC1, US-ADM-08-AC2)', async () => {
    const category = await audited('MENU_CATEGORY_CREATED', () =>
      call('post', 'menu/categories', { name: `Nhật ký ${randomUUID()}` }),
    );
    const renamed = await audited('MENU_CATEGORY_UPDATED', () =>
      call('patch', `menu/categories/${category.body.id}`, { archived: true }),
    );
    expect(renamed.entry).toMatchObject({ before: { archived: false }, after: { archived: true } });

    const item = await audited('MENU_ITEM_CREATED', () =>
      call('post', 'menu/items', {
        categoryId: category.body.id,
        name: 'Bún chả',
        priceCredits: 20,
      }),
    );
    const repriced = await audited('MENU_ITEM_UPDATED', () =>
      call('patch', `menu/items/${item.body.id}`, { priceCredits: 25 }),
    );
    expect(repriced.entry).toMatchObject({
      entityId: item.body.id,
      before: { ...item.body, priceCredits: 20 },
      after: { ...item.body, priceCredits: 25 },
    });
  });

  it('records staff accounts and kiosks, never a password or key (US-ADM-08-AC1, US-ADM-08-AC2)', async () => {
    const password = 'audit-secret-1';
    const user = await audited('USER_CREATED', () =>
      call('post', 'users', {
        role: 'ACCOUNTANT',
        fullName: 'Kế toán nhật ký',
        email: `audit-${randomUUID()}@example.test`,
        password,
      }),
    );
    const promoted = await audited('USER_UPDATED', () =>
      call('patch', `users/${user.body.id}`, { role: 'CAFE_MANAGER', password }),
    );
    expect(promoted.entry).toMatchObject({
      before: { role: 'ACCOUNTANT' },
      after: { role: 'CAFE_MANAGER' },
    });
    const deactivated = await audited('USER_UPDATED', () =>
      call('patch', `users/${user.body.id}`, { status: 'DEACTIVATED' }),
    );
    expect(deactivated.entry).toMatchObject({
      before: { status: 'ACTIVE' },
      after: { status: 'DEACTIVATED' },
    });

    const kiosk = await audited('KIOSK_REGISTERED', () =>
      call('post', 'kiosk-devices', { name: 'Kiosk nhật ký' }),
    );
    const revoked = await audited('KIOSK_REVOKED', () =>
      call('delete', `kiosk-devices/${kiosk.body.id}`),
    );
    expect(revoked.entry).toMatchObject({
      entityId: kiosk.body.id,
      before: { active: true },
      after: { active: false },
    });

    const logged = JSON.stringify(
      [user, promoted, kiosk].map(({ entry }) => [entry.before, entry.after]),
    );
    expect(logged).not.toContain(password);
    expect(logged).not.toContain(kiosk.body.deviceKey);
    expect(logged).not.toMatch(/passwordHash|argon2/);
  });

  it('records money actions (US-ADM-08-AC1, US-ADM-08-AC2)', async () => {
    await audited('CASH_TOPUP_CREATED', () =>
      call('post', 'topups/cash', { studentId, amountCredits: 50 }),
    );
    await audited('REFUND_CREATED', () =>
      call('post', 'refunds', { studentId, amountCredits: 5, method: 'CASH' }),
    );
    await audited('ADJUSTMENT_CREATED', () =>
      call('post', 'adjustments', { studentId, amountCredits: 5, reason: 'Sửa lỗi' }),
    );

    const assignId = await unmatchedTransfer();
    const assigned = await audited('SEPAY_TX_ASSIGNED', () =>
      call('post', `sepay-transactions/${assignId}/assign`, { studentId }),
    );
    expect(assigned.entry).toMatchObject({
      entityId: String(assignId),
      before: { status: 'UNMATCHED', studentId: null, creditedCredits: null, resolvedById: null },
      after: { status: 'RESOLVED', studentId, creditedCredits: 20, resolvedById: adminId },
    });
    const ignoreId = await unmatchedTransfer();
    const ignored = await audited('SEPAY_TX_IGNORED', () =>
      call('post', `sepay-transactions/${ignoreId}/ignore`, { reason: 'Học phí' }),
    );
    expect(ignored.entry).toMatchObject({
      before: { status: 'UNMATCHED', resolutionNote: null },
      after: { status: 'IGNORED', resolutionNote: 'Học phí' },
    });

    const { parentId } = await prisma.parentStudent.findFirstOrThrow({ where: { studentId } });
    const topUp = await prisma.topUp.create({
      data: {
        studentId,
        parentId,
        amountCredits: 20,
        amountVnd: 20_000,
        paymentCode: `SC${randomInt(1e7, 1e8)}`,
        expiresAt: new Date(),
        status: 'PAID',
        needsReview: true,
      },
    });
    const reviewed = await audited('TOPUP_REVIEWED', () =>
      call('post', `topups/${topUp.id}/reviewed`),
    );
    expect(reviewed.entry).toMatchObject({
      before: { needsReview: true },
      after: { needsReview: false },
    });

    const card = await call('post', `students/${studentId}/cards`);
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { available: true, archived: false, soldOutDate: null, category: { archived: false } },
    });
    const { order } = await posService.charge(adminId, {
      cardCode: card.body.code,
      items: [{ menuItemId: item.id, quantity: 1 }],
      idempotencyKey: randomUUID(),
    });
    const voided = await audited('order.void', () =>
      request(app)
        .post(`/api/v1/pos/orders/${order.id}/void`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'Nhầm món' })
        .expect(200),
    );
    expect(voided.entry).toMatchObject({
      entityId: order.id,
      before: { status: 'COMPLETED', voidReason: null, voidedById: null },
      after: { status: 'VOIDED', voidReason: 'Nhầm món', voidedById: adminId },
    });
  });

  it('records a POS sale once, even when it is retried, and nothing when it is declined (US-ADM-08-AC1)', async () => {
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'cashier1', password: DEMO_PASSWORD })
      .expect(200);
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { available: true, archived: false, soldOutDate: null, category: { archived: false } },
      orderBy: { priceCredits: 'asc' },
    });
    const student = await call('post', 'students', {
      studentCode: `A${randomInt(1e8)}`,
      fullName: 'Học sinh mua hàng',
      className: '6A',
    });
    const card = await call('post', `students/${student.body.id}/cards`);
    await call('post', 'topups/cash', {
      studentId: student.body.id,
      amountCredits: item.priceCredits, // enough for one sale only
    });
    const last = await prisma.auditLog.findFirstOrThrow({ orderBy: { id: 'desc' } });
    const charge = (idempotencyKey: string) =>
      request(app)
        .post('/api/v1/pos/orders')
        .set('Authorization', `Bearer ${login.body.accessToken}`)
        .send({
          cardCode: card.body.code,
          items: [{ menuItemId: item.id, quantity: 1 }],
          idempotencyKey,
        });

    const key = randomUUID();
    const [first] = await Promise.all([charge(key).expect(201), charge(key).expect(201)]);
    await charge(key).expect(201);
    await charge(randomUUID()).expect(422);

    const entries = await prisma.auditLog.findMany({ where: { id: { gt: last.id } } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'order.charge',
      entity: 'Order',
      entityId: first.body.order.id,
      actorId: login.body.user.id,
      before: null,
      after: first.body.order,
      ip: expect.any(String),
    });
  });
});
