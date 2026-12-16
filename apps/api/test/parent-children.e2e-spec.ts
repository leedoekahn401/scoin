import { Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { hashSecret } from '../src/common/utils/hash';
import { kioskService } from '../src/modules/kiosk/kiosk.service';
import { mailService } from '../src/modules/notifications/mail.service';
import { posService } from '../src/modules/pos/pos.service';
import { postLedgerTransaction, schoolWalletId } from '../src/modules/wallet/ledger.service';
import { walletService } from '../src/modules/wallet/wallet.service';
import { prisma } from '../src/prisma';

describe('Parent linked children (FR-FAM-04)', () => {
  const app = createApp();
  const path = '/api/v1/parent/children';
  const password = 'Parent-test-1';
  const cardId = randomUUID();
  const issuedAt = new Date('2026-01-01T00:00:00Z');
  let parentToken: string;
  let coParentToken: string;
  let unlinkedToken: string;
  let adminToken: string;
  let parentId: string;
  let coParentId: string;
  let childId: string;
  let childCode: string;
  let secondChildId: string;

  async function signIn(email: string): Promise<string> {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    return res.body.accessToken;
  }

  beforeAll(async () => {
    const passwordHash = await hashSecret(password);
    const createUser = (role: Role) =>
      prisma.user.create({
        data: { email: `${randomUUID()}@test.local`, fullName: role, role, passwordHash },
      });
    const [parent, unlinkedParent, otherParent, admin] = await Promise.all([
      createUser(Role.PARENT),
      createUser(Role.PARENT),
      createUser(Role.PARENT),
      createUser(Role.ADMIN),
    ]);
    parentToken = await signIn(parent.email!);
    coParentToken = await signIn(otherParent.email!);
    unlinkedToken = await signIn(unlinkedParent.email!);
    adminToken = await signIn(admin.email!);
    parentId = parent.id;
    coParentId = otherParent.id;

    const createChild = (fullName: string, parentId: string) =>
      prisma.student.create({
        data: {
          studentCode: `P${randomUUID()}`,
          fullName,
          className: '7A',
          wallet: { create: {} },
          parents: { create: { parentId } },
        },
      });
    const child = await createChild('Học sinh thứ nhất', parent.id);
    childId = child.id;
    childCode = child.studentCode;
    secondChildId = (await createChild('Học sinh thứ hai', parent.id)).id;
    await createChild('Học sinh của phụ huynh khác', otherParent.id);
    await prisma.parentStudent.create({ data: { parentId: otherParent.id, studentId: childId } });
    await prisma.student.update({
      where: { id: childId },
      data: { dailyLimitCredits: 40, lowBalanceThreshold: 20 },
    });
    await prisma.card.createMany({
      data: [
        {
          id: cardId,
          studentId: childId,
          code: randomUUID(),
          issuedAt,
          issuedById: admin.id,
          status: 'LOCKED',
        },
        { studentId: secondChildId, code: randomUUID(), issuedById: admin.id, status: 'REPLACED' },
      ],
    });
    const expiresAt = new Date(Date.now() + 86_400_000);
    await prisma.creditRequest.createMany({
      data: [
        { studentId: childId, amountCredits: 20, expiresAt },
        { studentId: childId, amountCredits: 30, expiresAt, status: 'DECLINED' },
      ],
    });
    await prisma.$transaction(async (tx) => {
      await walletService.credit(tx, {
        studentId: childId,
        amountCredits: 100,
        type: 'TOPUP_CASH',
        refType: 'TOP_UP',
        refId: randomUUID(),
      });
      await walletService.debit(tx, {
        studentId: childId,
        amountCredits: 30,
        type: 'PURCHASE',
        refType: 'ORDER',
        refId: randomUUID(),
      });
      const voidedOrderId = randomUUID();
      await walletService.debit(tx, {
        studentId: childId,
        amountCredits: 10,
        type: 'PURCHASE',
        refType: 'ORDER',
        refId: voidedOrderId,
      });
      await walletService.credit(tx, {
        studentId: childId,
        amountCredits: 10,
        type: 'VOID_REVERSAL',
        refType: 'ORDER',
        refId: voidedOrderId,
      });
    });
  });

  afterAll(() => prisma.$disconnect());

  it('returns summaries only for the signed-in parent’s linked children (US-PAR-01-AC1)', async () => {
    const res = await request(app)
      .get(path)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    expect(res.body).toHaveLength(2);
    expect(res.body).toEqual(
      expect.arrayContaining([
        {
          studentId: childId,
          fullName: 'Học sinh thứ nhất',
          className: '7A',
          photoUrl: null,
          balanceCredits: 70,
          spentTodayCredits: 30,
          dailyLimitCredits: 40,
          lowBalanceThreshold: 20,
          cardStatus: 'LOCKED',
          pendingRequests: 1,
        },
        {
          studentId: secondChildId,
          fullName: 'Học sinh thứ hai',
          className: '7A',
          photoUrl: null,
          balanceCredits: 0,
          spentTodayCredits: 0,
          dailyLimitCredits: null,
          lowBalanceThreshold: null,
          cardStatus: null,
          pendingRequests: 0,
        },
      ]),
    );
  });

  it('returns an empty list for a parent with no links (US-PAR-01-AC2)', async () => {
    await request(app).get(path).set('Authorization', `Bearer ${unlinkedToken}`).expect(200, []);
  });

  it('rejects a signed-in user with a different role', async () => {
    await request(app).get(path).set('Authorization', `Bearer ${adminToken}`).expect(403);
  });

  it('returns child details with net daily spending and the other parent for either viewer (US-PAR-02-AC1, US-PAR-02-AC2)', async () => {
    const expected = {
      studentId: childId,
      studentCode: childCode,
      fullName: 'Học sinh thứ nhất',
      className: '7A',
      photoUrl: null,
      balanceCredits: 70,
      spentTodayCredits: 30,
      dailyLimitCredits: 40,
      remainingTodayCredits: 10,
      lowBalanceThreshold: 20,
      cardStatus: 'LOCKED',
      card: { id: cardId, status: 'LOCKED', issuedAt: issuedAt.toISOString() },
      pendingRequests: 1,
    };
    const detailPath = `${path}/${childId}`;

    await request(app)
      .get(detailPath)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200, { ...expected, coParents: [{ id: coParentId, fullName: Role.PARENT }] });
    await request(app)
      .get(detailPath)
      .set('Authorization', `Bearer ${coParentToken}`)
      .expect(200, { ...expected, coParents: [{ id: parentId, fullName: Role.PARENT }] });
  });

  it('returns null card and allowance when the child has no current card or limit', async () => {
    const res = await request(app)
      .get(`${path}/${secondChildId}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    expect(res.body).toMatchObject({
      studentId: secondChildId,
      cardStatus: null,
      card: null,
      remainingTodayCredits: null,
      coParents: [],
    });
  });

  it('rejects detail requests without a token, parent role, or link to that child (US-PAR-01-AC3)', async () => {
    const detailPath = `${path}/${secondChildId}`;
    await request(app).get(detailPath).expect(401);
    await request(app).get(detailPath).set('Authorization', `Bearer ${adminToken}`).expect(403);
    const res = await request(app)
      .get(detailPath)
      .set('Authorization', `Bearer ${coParentToken}`)
      .expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects malformed student IDs', async () => {
    await request(app)
      .get(`${path}/invalid-id`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(400);
  });

  describe('Shared child controls (FR-CTL-01…03)', () => {
    function patchControls(studentId: string, body: object, token?: string) {
      const patch = request(app).patch(`${path}/${studentId}/controls`).send(body);
      return token ? patch.set('Authorization', `Bearer ${token}`) : patch;
    }

    it('rejects invalid input and parents without a link (US-PAR-06-AC1, US-PAR-06-AC5)', async () => {
      const valid = { dailyLimitCredits: 40 };
      await patchControls(childId, valid).expect(401);
      await patchControls(childId, valid, adminToken).expect(403);
      await patchControls(childId, valid, unlinkedToken).expect(403);
      await patchControls('invalid-id', valid, parentToken).expect(400);
      for (const body of [
        { dailyLimitCredits: 0 },
        { dailyLimitCredits: 1001 },
        { dailyLimitCredits: 2.5 },
        { dailyLimitCredits: '40' },
        { lowBalanceThreshold: 0 },
        { lowBalanceThreshold: 10_001 },
      ]) {
        await patchControls(childId, body, parentToken).expect(400);
      }
    });

    it('merges changes from both parents and lets either parent remove a control (US-PAR-06-AC2, US-PAR-06-AC3, US-PAR-07-AC1)', async () => {
      const child = await prisma.student.create({
        data: {
          studentCode: `P${randomUUID()}`,
          fullName: 'Shared controls',
          className: '7A',
          wallet: { create: {} },
          parents: { create: [{ parentId }, { parentId: coParentId }] },
        },
      });
      const [updated] = await Promise.all([
        patchControls(child.id, { dailyLimitCredits: 1000 }, parentToken).expect(200),
        patchControls(child.id, { lowBalanceThreshold: 10_000 }, coParentToken).expect(200),
      ]);
      expect(updated.body).toMatchObject({
        studentId: child.id,
        dailyLimitCredits: 1000,
        remainingTodayCredits: 1000,
        coParents: [{ id: coParentId }],
      });
      const detail = await request(app)
        .get(`${path}/${child.id}`)
        .set('Authorization', `Bearer ${coParentToken}`)
        .expect(200);
      expect(detail.body).toMatchObject({ dailyLimitCredits: 1000, lowBalanceThreshold: 10_000 });

      await prisma.student.update({ where: { id: child.id }, data: { lowBalanceAlerted: true } });
      await patchControls(child.id, { lowBalanceThreshold: 10_000 }, coParentToken).expect(200);
      expect(await prisma.student.findUniqueOrThrow({ where: { id: child.id } })).toMatchObject({
        lowBalanceAlerted: true,
      });

      const withoutLimit = await patchControls(
        child.id,
        { dailyLimitCredits: null },
        coParentToken,
      ).expect(200);
      expect(withoutLimit.body).toMatchObject({
        dailyLimitCredits: null,
        remainingTodayCredits: null,
        lowBalanceThreshold: 10_000,
      });
      const withoutAlert = await patchControls(
        child.id,
        { lowBalanceThreshold: null },
        parentToken,
      ).expect(200);
      expect(withoutAlert.body).toMatchObject({
        dailyLimitCredits: null,
        lowBalanceThreshold: null,
      });
      expect(await prisma.student.findUniqueOrThrow({ where: { id: child.id } })).toMatchObject({
        lowBalanceAlerted: false,
      });
    });

    it('applies the committed limit to a charge waiting to lock the wallet (US-PAR-06-AC4)', async () => {
      const cashier = await prisma.user.findUniqueOrThrow({ where: { username: 'cashier1' } });
      const card = await prisma.card.create({
        data: { studentId: secondChildId, code: randomUUID(), issuedById: cashier.id },
      });
      const category = await prisma.menuCategory.create({ data: { name: 'Controls test' } });
      const item = await prisma.menuItem.create({
        data: { categoryId: category.id, name: 'Test item', priceCredits: 10 },
      });
      await prisma.$transaction((tx) =>
        walletService.credit(tx, {
          studentId: secondChildId,
          amountCredits: 25,
          type: 'TOPUP_CASH',
          refType: 'TOP_UP',
          refId: randomUUID(),
        }),
      );

      let resumeCharge!: () => void;
      let reachedLock!: () => void;
      const paused = new Promise<void>((resolve) => {
        resumeCharge = resolve;
      });
      const ready = new Promise<void>((resolve) => {
        reachedLock = resolve;
      });
      const lockWallet = walletService.lockWallet.bind(walletService);
      const spy = jest
        .spyOn(walletService, 'lockWallet')
        .mockImplementationOnce(async (...args) => {
          reachedLock();
          await paused;
          return lockWallet(...args);
        });
      const idempotencyKey = randomUUID();
      const charge = posService.charge(cashier.id, {
        cardCode: card.code,
        items: [{ menuItemId: item.id, quantity: 1 }],
        idempotencyKey,
      });
      try {
        await Promise.race([ready, charge]);
        await patchControls(secondChildId, { dailyLimitCredits: 5 }, parentToken).expect(200);
        resumeCharge();
        await expect(charge).rejects.toMatchObject({ code: 'DAILY_LIMIT_REACHED' });
        expect(await prisma.order.findUnique({ where: { idempotencyKey } })).toBeNull();
        expect(
          await prisma.wallet.findUniqueOrThrow({ where: { studentId: secondChildId } }),
        ).toMatchObject({ balanceCredits: 25 });
      } finally {
        resumeCharge();
        await charge.catch(() => undefined);
        spy.mockRestore();
      }
    });
  });

  describe('Parent card locking (FR-CTL-04)', () => {
    const lockCard = (studentId: string) => request(app).post(`${path}/${studentId}/card/lock`);
    const bearer = (token: string) => `Bearer ${token}`;

    it('requires a valid student ID and a linked parent (US-PAR-08-AC5)', async () => {
      await lockCard(childId).expect(401);
      await lockCard(childId).set('Authorization', bearer(adminToken)).expect(403);
      await lockCard(childId).set('Authorization', bearer(unlinkedToken)).expect(403);
      await lockCard('invalid-id').set('Authorization', bearer(parentToken)).expect(400);
    });

    it('returns current child details when there is no active card (US-PAR-08-AC4)', async () => {
      const child = await prisma.student.create({
        data: {
          studentCode: `P${randomUUID()}`,
          fullName: 'No active card',
          className: '7A',
          wallet: { create: {} },
          parents: { create: { parentId } },
        },
      });
      const res = await lockCard(child.id).set('Authorization', bearer(parentToken)).expect(200);
      expect(res.body).toMatchObject({ studentId: child.id, card: null, cardStatus: null });
    });

    it('locks the card once for both parents and stops a pending POS charge (US-PAR-08-AC1, US-PAR-08-AC2, US-KIO-01-AC2)', async () => {
      const cashier = await prisma.user.findUniqueOrThrow({ where: { username: 'cashier1' } });
      const child = await prisma.student.create({
        data: {
          studentCode: `P${randomUUID()}`,
          fullName: 'Card lock',
          className: '7A',
          wallet: { create: {} },
          parents: { create: [{ parentId }, { parentId: coParentId }] },
        },
      });
      const card = await prisma.card.create({
        data: { studentId: child.id, code: randomUUID(), issuedById: cashier.id },
      });
      const category = await prisma.menuCategory.create({ data: { name: 'Card lock test' } });
      const item = await prisma.menuItem.create({
        data: { categoryId: category.id, name: 'Test item', priceCredits: 10 },
      });
      await prisma.$transaction((tx) =>
        walletService.credit(tx, {
          studentId: child.id,
          amountCredits: 25,
          type: 'TOPUP_CASH',
          refType: 'TOP_UP',
          refId: randomUUID(),
        }),
      );

      let resumeCharge!: () => void;
      let reachedLock!: () => void;
      const paused = new Promise<void>((resolve) => {
        resumeCharge = resolve;
      });
      const ready = new Promise<void>((resolve) => {
        reachedLock = resolve;
      });
      const lockWallet = walletService.lockWallet.bind(walletService);
      const walletSpy = jest
        .spyOn(walletService, 'lockWallet')
        .mockImplementationOnce(async (...args) => {
          reachedLock();
          await paused;
          return lockWallet(...args);
        });
      const mailSpy = jest.spyOn(mailService, 'send').mockResolvedValue();
      const idempotencyKey = randomUUID();
      const charge = posService.charge(cashier.id, {
        cardCode: card.code,
        items: [{ menuItemId: item.id, quantity: 1 }],
        idempotencyKey,
      });

      try {
        await Promise.race([ready, charge]);
        const results = await Promise.all([
          lockCard(child.id).set('Authorization', bearer(parentToken)).expect(200),
          lockCard(child.id).set('Authorization', bearer(coParentToken)).expect(200),
        ]);
        for (const { body } of results) {
          expect(body).toMatchObject({
            studentId: child.id,
            card: { id: card.id, status: 'LOCKED' },
            cardStatus: 'LOCKED',
          });
        }

        resumeCharge();
        await expect(charge).rejects.toMatchObject({ code: 'CARD_INACTIVE' });
        await expect(kioskService.identify(card.code)).rejects.toMatchObject({
          code: 'CARD_INACTIVE',
        });
        expect(await prisma.order.findUnique({ where: { idempotencyKey } })).toBeNull();
        expect(
          await prisma.wallet.findUniqueOrThrow({ where: { studentId: child.id } }),
        ).toMatchObject({ balanceCredits: 25 });
        const notices = await prisma.notification.findMany({
          where: { type: 'CARD_LOCKED', data: { path: ['cardId'], equals: card.id } },
          select: { userId: true },
        });
        expect(notices.map(({ userId }) => userId).sort()).toEqual([parentId, coParentId].sort());
        expect(mailSpy).toHaveBeenCalledTimes(2);
      } finally {
        resumeCharge();
        await charge.catch(() => undefined);
        walletSpy.mockRestore();
        mailSpy.mockRestore();
      }
    });
  });

  describe('Child transaction history (UC-03)', () => {
    const history = (studentId: string) => request(app).get(`${path}/${studentId}/transactions`);
    const bearer = (token: string) => `Bearer ${token}`;

    it('requires a linked parent and validates transaction filters (US-PAR-01-AC3)', async () => {
      await history(childId).expect(401);
      await history(childId).set('Authorization', bearer(adminToken)).expect(403);
      await history(childId).set('Authorization', bearer(unlinkedToken)).expect(403);
      await history(secondChildId).set('Authorization', bearer(coParentToken)).expect(403);
      await history('invalid-id').set('Authorization', bearer(parentToken)).expect(400);
      for (const query of [
        { from: '2026-03-02', to: '2026-03-01' },
        { from: '2026-02-30' },
        { type: 'UNKNOWN' },
        { page: 0 },
        { pageSize: 101 },
      ]) {
        await history(childId).set('Authorization', bearer(parentToken)).query(query).expect(400);
      }
    });

    it('paginates the student ledger by Vietnam date and includes the saved order lines (US-PAR-02-AC3, US-PAR-02-AC4, US-PAR-02-AC5, US-POS-04-AC5)', async () => {
      const cashier = await prisma.user.findUniqueOrThrow({ where: { username: 'cashier1' } });
      const child = await prisma.student.create({
        data: {
          studentCode: `P${randomUUID()}`,
          fullName: 'Transaction history',
          className: '7A',
          wallet: { create: {} },
          parents: { create: [{ parentId }, { parentId: coParentId }] },
        },
        include: { wallet: true },
      });
      const walletId = child.wallet!.id;
      const card = await prisma.card.create({
        data: { studentId: child.id, code: randomUUID(), issuedById: cashier.id },
      });
      const category = await prisma.menuCategory.create({ data: { name: 'History test' } });
      const item = await prisma.menuItem.create({
        data: { categoryId: category.id, name: 'Current name', priceCredits: 50 },
      });
      const order = await prisma.order.create({
        data: {
          studentId: child.id,
          cardId: card.id,
          cashierId: cashier.id,
          idempotencyKey: randomUUID(),
          totalCredits: 14,
          pinVerified: false,
          items: {
            create: {
              menuItemId: item.id,
              nameSnapshot: 'Original name',
              unitPriceCredits: 7,
              quantity: 2,
            },
          },
        },
      });
      const from = '2026-03-02';
      const purchaseAt = '2026-03-01T17:00:00.000Z';
      const reversalAt = '2026-03-02T16:59:59.999Z';
      await prisma.$transaction(async (tx) => {
        const office = await schoolWalletId(tx, 'CASH_OFFICE');
        const cafeteria = await schoolWalletId(tx, 'CAFETERIA');
        const topUp = (at: string) =>
          postLedgerTransaction(tx, {
            type: 'TOPUP_CASH',
            fromWalletId: office,
            toWalletId: walletId,
            amountCredits: 25,
            refType: 'TOP_UP',
            refId: randomUUID(),
            at: new Date(at),
          });
        await topUp('2026-03-01T16:59:59.999Z');
        await postLedgerTransaction(tx, {
          type: 'PURCHASE',
          fromWalletId: walletId,
          toWalletId: cafeteria,
          amountCredits: 14,
          refType: 'ORDER',
          refId: order.id,
          actorId: cashier.id,
          at: new Date(purchaseAt),
        });
        await postLedgerTransaction(tx, {
          type: 'VOID_REVERSAL',
          fromWalletId: cafeteria,
          toWalletId: walletId,
          amountCredits: 14,
          refType: 'ORDER',
          refId: order.id,
          at: new Date(reversalAt),
        });
        await topUp('2026-03-02T17:00:00.000Z');
      });

      const first = await history(child.id)
        .set('Authorization', bearer(parentToken))
        .query({ from, to: from, pageSize: 1 })
        .expect(200);
      expect(first.body).toMatchObject({
        total: 2,
        page: 1,
        pageSize: 1,
        items: [
          { type: 'VOID_REVERSAL', amountCredits: 14, balanceAfter: 25, createdAt: reversalAt },
        ],
      });
      const second = await history(child.id)
        .set('Authorization', bearer(coParentToken))
        .query({ from, to: from, page: 2, pageSize: 1 })
        .expect(200);
      expect(second.body).toMatchObject({
        total: 2,
        page: 2,
        pageSize: 1,
        items: [
          {
            id: expect.any(String),
            walletId,
            type: 'PURCHASE',
            amountCredits: -14,
            balanceAfter: 11,
            createdAt: purchaseAt,
            refId: order.id,
            actorName: cashier.fullName,
            items: [
              {
                menuItemId: item.id,
                nameSnapshot: 'Original name',
                unitPriceCredits: 7,
                quantity: 2,
              },
            ],
          },
        ],
      });
      const filtered = await history(child.id)
        .set('Authorization', bearer(parentToken))
        .query({ from, to: from, type: 'PURCHASE' })
        .expect(200);
      expect(filtered.body).toEqual({ items: second.body.items, total: 1, page: 1, pageSize: 20 });

      const all = await history(child.id).set('Authorization', bearer(parentToken)).expect(200);
      expect(all.body.items.map((tx: { createdAt: string }) => tx.createdAt)).toEqual([
        '2026-03-02T17:00:00.000Z',
        reversalAt,
        purchaseAt,
        '2026-03-01T16:59:59.999Z',
      ]);
    });
  });
});
