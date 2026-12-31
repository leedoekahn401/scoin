import { CardStatus, LedgerType, Role } from '@prisma/client';
import { PIN_MAX_ATTEMPTS } from '@schoolcoin/types';
import { randomUUID } from 'node:crypto';
import { AppError } from '../src/common/errors/app-error';
import type { AuthUser } from '../src/common/http/auth';
import { hashSecret } from '../src/common/utils/hash';
import { vnToday } from '../src/common/utils/vn-day';
import { financeService as finance } from '../src/modules/finance/finance.service';
import { kioskService as kiosk } from '../src/modules/kiosk/kiosk.service';
import { posService as pos } from '../src/modules/pos/pos.service';
import { topupsService as topups } from '../src/modules/topups/topups.service';
import { walletService as wallets } from '../src/modules/wallet/wallet.service';
import { mailService } from '../src/modules/notifications/mail.service';
import { prisma } from '../src/prisma';

const DAY_MS = 24 * 60 * 60 * 1000;

// UC-08 / UC-09 and B5 against the e2e database. The PIN threshold is the seeded 50 credits.
describe('POS (UC-08, UC-09)', () => {
  // No real SMTP: its DNS lookup can outlast the test timeout.
  beforeAll(() => jest.spyOn(mailService, 'send').mockResolvedValue(undefined));
  let cashier: AuthUser;
  let otherCashier: AuthUser;
  let manager: AuthUser;
  let rice: string; // 30 credits
  let water: string; // 5 credits
  let pinHash: string;

  beforeAll(async () => {
    pinHash = await hashSecret('1234');
    const staff = async (role: Role): Promise<AuthUser> => {
      const u = await prisma.user.create({
        data: { role, username: `u${randomUUID()}`, fullName: `Staff ${role}`, passwordHash: 'x' },
      });
      return { id: u.id, email: '', role };
    };
    cashier = await staff(Role.CASHIER);
    otherCashier = await staff(Role.CASHIER);
    manager = await staff(Role.CAFE_MANAGER);

    const category = await prisma.menuCategory.create({
      data: { name: `POS test ${randomUUID()}` },
    });
    const item = (name: string, priceCredits: number) =>
      prisma.menuItem.create({ data: { categoryId: category.id, name, priceCredits } });
    rice = (await item('Cơm gà', 30)).id;
    water = (await item('Nước suối', 5)).id;
  });

  afterAll(() => prisma.$disconnect());

  async function newStudent(
    opts: { balance?: number; dailyLimit?: number; lowBalance?: number } = {},
  ) {
    const student = await prisma.student.create({
      data: {
        studentCode: `T${randomUUID().slice(0, 8)}`,
        fullName: 'Học sinh thử',
        className: '6A',
        photoUrl: '/uploads/thu.jpg',
        pinHash,
        dailyLimitCredits: opts.dailyLimit ?? null,
        lowBalanceThreshold: opts.lowBalance ?? null,
        wallet: { create: {} },
      },
    });
    const card = await prisma.card.create({
      data: { studentId: student.id, code: `C${randomUUID()}`, issuedById: manager.id },
    });
    if (opts.balance) {
      await prisma.$transaction((tx) =>
        wallets.credit(tx, {
          studentId: student.id,
          amountCredits: opts.balance!,
          type: LedgerType.TOPUP_CASH,
          refType: 'TOP_UP',
          refId: randomUUID(),
        }),
      );
    }
    return { studentId: student.id, cardCode: card.code, cardId: card.id };
  }

  const cart = (cardCode: string, lines: [string, number][], pin?: string) => ({
    cardCode,
    items: lines.map(([menuItemId, quantity]) => ({ menuItemId, quantity })),
    pin,
    idempotencyKey: randomUUID(),
  });

  async function balance(studentId: string) {
    return (await prisma.wallet.findUniqueOrThrow({ where: { studentId } })).balanceCredits;
  }

  /** Links a new parent; the result counts the low-balance alerts they got. */
  async function linkParent(studentId: string) {
    const parent = await prisma.user.create({
      data: {
        role: Role.PARENT,
        email: `p${randomUUID()}@x.vn`,
        fullName: 'Phụ huynh',
        passwordHash: 'x',
      },
    });
    await prisma.parentStudent.create({ data: { parentId: parent.id, studentId } });
    return () => prisma.notification.count({ where: { userId: parent.id, type: 'LOW_BALANCE' } });
  }

  async function rejects(promise: Promise<unknown>, code: string) {
    const err = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
    return err as AppError;
  }

  describe('menu and lookup', () => {
    it('hides items that are sold out today, unavailable or archived, and refuses to charge them (US-POS-01-AC2, US-MGR-01-AC3, US-MGR-02-AC1, US-MGR-02-AC2)', async () => {
      const { categoryId } = await prisma.menuItem.findUniqueOrThrow({ where: { id: rice } });
      const archivedCategory = await prisma.menuCategory.create({
        data: { name: `Archived ${randomUUID()}`, archived: true },
      });
      const hidden = (data: object) =>
        prisma.menuItem.create({
          data: { categoryId, name: 'Không bán', priceCredits: 10, ...data },
        });
      const soldOut = await hidden({ soldOutDate: vnToday() });
      const items = [
        soldOut,
        await hidden({ available: false }),
        await hidden({ archived: true }),
        await hidden({ categoryId: archivedCategory.id }),
      ];
      const menuIds = async (now?: Date) =>
        (await pos.menu(now)).flatMap((c) => c.items.map((i) => i.id));

      const today = await menuIds();
      expect(today).toEqual(expect.arrayContaining([rice, water]));
      const { cardCode } = await newStudent({ balance: 50 });
      for (const item of items) {
        expect(today).not.toContain(item.id);
        await rejects(pos.charge(cashier.id, cart(cardCode, [[item.id, 1]])), 'ITEM_UNAVAILABLE');
      }
      expect(await menuIds(new Date(Date.now() + DAY_MS))).toContain(soldOut.id);
    });

    it('shows balance and what is left of the daily limit (US-POS-02-AC3)', async () => {
      const s = await newStudent({ balance: 100, dailyLimit: 40 });
      await pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]]));
      // toEqual, not toMatchObject: an extra field would show the cashier more than NFR-PRV-02 allows.
      expect(await pos.lookup(s.cardCode)).toEqual({
        studentId: s.studentId,
        fullName: 'Học sinh thử',
        className: '6A',
        photoUrl: '/uploads/thu.jpg',
        balance: 70,
        remainingToday: 10,
        pinThreshold: 50,
        pinLocked: false,
      });
    });

    it('refuses a locked or replaced card (US-POS-02-AC4, US-ADM-02-AC3)', async () => {
      const s = await newStudent({ balance: 100 });
      for (const status of [CardStatus.LOCKED, CardStatus.REPLACED]) {
        await prisma.card.update({ where: { id: s.cardId }, data: { status } });
        await rejects(pos.lookup(s.cardCode), 'CARD_INACTIVE');
        await rejects(pos.charge(cashier.id, cart(s.cardCode, [[water, 1]])), 'CARD_INACTIVE');
      }
      expect(await balance(s.studentId)).toBe(100);
    });

    it('refuses the active card of a deactivated student (US-POS-02-AC4)', async () => {
      const s = await newStudent();
      await prisma.student.update({ where: { id: s.studentId }, data: { active: false } });
      await rejects(pos.lookup(s.cardCode), 'CARD_INACTIVE');
      await rejects(kiosk.identify(s.cardCode), 'CARD_INACTIVE');
    });

    it('refuses an unknown card at the POS and the kiosk (US-POS-02-AC4, US-KIO-01-AC2)', async () => {
      const unknown = `C${randomUUID()}`;
      const err = await rejects(pos.lookup(unknown), 'CARD_NOT_FOUND');
      expect(err.status).toBe(404);
      await rejects(pos.charge(cashier.id, cart(unknown, [[water, 1]])), 'CARD_NOT_FOUND');
      await rejects(kiosk.identify(unknown), 'CARD_NOT_FOUND');
    });
  });

  describe('charge', () => {
    it('debits the wallet, snapshots prices and posts one PURCHASE (US-POS-04-AC1)', async () => {
      const s = await newStudent({ balance: 100 });
      const res = await pos.charge(
        cashier.id,
        cart(s.cardCode, [
          [rice, 1],
          [water, 2],
        ]),
      );

      expect(res.balanceAfter).toBe(60);
      expect(res.order).toMatchObject({
        totalCredits: 40,
        status: 'COMPLETED',
        pinVerified: false,
      });
      expect(res.order.items.map((i) => [i.nameSnapshot, i.unitPriceCredits, i.quantity])).toEqual([
        ['Cơm gà', 30, 1],
        ['Nước suối', 5, 2],
      ]);
      expect(await balance(s.studentId)).toBe(60);
      expect(
        await prisma.ledgerTransaction.count({ where: { refId: res.order.id, type: 'PURCHASE' } }),
      ).toBe(1);
    });

    it('keeps a past order unchanged when its item is renamed and repriced (US-POS-04-AC5, US-MGR-01-AC4)', async () => {
      const s = await newStudent({ balance: 100 });
      const { categoryId } = await prisma.menuItem.findUniqueOrThrow({ where: { id: rice } });
      const item = await prisma.menuItem.create({
        data: { categoryId, name: 'Bún chả', priceCredits: 20 },
      });
      const buy = async () =>
        (await pos.charge(cashier.id, cart(s.cardCode, [[item.id, 1]]))).order;
      const old = await buy();
      await prisma.menuItem.update({
        where: { id: item.id },
        data: { name: 'Bún chả đặc biệt', priceCredits: 25 },
      });

      const orders = [await buy(), (await pos.today(cashier)).find((o) => o.id === old.id)!];
      expect(
        orders.map((o) => [o.totalCredits, o.items[0].nameSnapshot, o.items[0].unitPriceCredits]),
      ).toEqual([
        [25, 'Bún chả đặc biệt', 25],
        [20, 'Bún chả', 20],
      ]);
      expect(await balance(s.studentId)).toBe(55);
    });

    it('declines a low balance and writes nothing (US-POS-04-AC2)', async () => {
      const s = await newStudent({ balance: 20 });
      const err = await rejects(
        pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]])),
        'INSUFFICIENT_BALANCE',
      );
      expect(err.details).toEqual({ balance: 20, total: 30 });
      expect(await prisma.order.count({ where: { studentId: s.studentId } })).toBe(0);
    });

    it('enforces the daily limit, counting voids back in (BR-04) (US-POS-04-AC4)', async () => {
      const s = await newStudent({ balance: 200, dailyLimit: 40 });
      const first = await pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]]));
      const err = await rejects(
        pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]])),
        'DAILY_LIMIT_REACHED',
      );
      expect(err.details).toEqual({ remainingToday: 10, total: 30, dailyLimit: 40 });

      await pos.void(cashier, first.order.id, 'Nhầm món');
      const again = await pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]]));
      expect(again.remainingToday).toBe(10);
    });

    it('charges once per idempotency key, also when retries race (US-POS-04-AC6)', async () => {
      const s = await newStudent({ balance: 100 });
      const dto = cart(s.cardCode, [[rice, 1]]);
      const [a, b] = await Promise.all([pos.charge(cashier.id, dto), pos.charge(cashier.id, dto)]);
      const c = await pos.charge(cashier.id, dto);

      expect(new Set([a.order.id, b.order.id, c.order.id]).size).toBe(1);
      expect(c.balanceAfter).toBe(70);
      expect(await balance(s.studentId)).toBe(70);
    });

    it('returns the order on a retry even if it used up the daily limit (US-POS-04-AC6)', async () => {
      const s = await newStudent({ balance: 100, dailyLimit: 30 });
      const dto = cart(s.cardCode, [[rice, 1]]);
      const first = await pos.charge(cashier.id, dto);

      const retry = await pos.charge(cashier.id, dto);
      expect(retry.order.id).toBe(first.order.id);
      expect(await balance(s.studentId)).toBe(70);
    });
  });

  describe('PIN (BR-05, BR-11)', () => {
    // A function: `rice` is only set once beforeAll has run.
    const big = (): [string, number][] => [[rice, 2]]; // 60 > 50

    it('accepts an order at the PIN threshold without a PIN (US-POS-03-AC1)', async () => {
      const s = await newStudent({ balance: 100 });
      const res = await pos.charge(
        cashier.id,
        cart(s.cardCode, [
          [rice, 1],
          [water, 4],
        ]),
      );

      expect(res.order).toMatchObject({ totalCredits: 50, pinVerified: false });
      expect(res.balanceAfter).toBe(50);
    });

    it('needs the PIN above the threshold (US-POS-03-AC2, US-POS-03-AC3)', async () => {
      const s = await newStudent({ balance: 100 });
      await rejects(pos.charge(cashier.id, cart(s.cardCode, big())), 'PIN_REQUIRED');
      const res = await pos.charge(cashier.id, cart(s.cardCode, big(), '1234'));
      expect(res.order.pinVerified).toBe(true);
    });

    it('uses a changed PIN threshold from the next order on (US-ADM-06-AC1)', async () => {
      const key = 'pinThresholdCredits';
      const before = await prisma.setting.findUniqueOrThrow({ where: { key } });
      const s = await newStudent({ balance: 100 });
      try {
        await prisma.setting.update({ where: { key }, data: { value: 29 } });
        await rejects(pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]])), 'PIN_REQUIRED');
        await prisma.setting.update({ where: { key }, data: { value: 30 } });
        const res = await pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]]));
        expect(res.order.pinVerified).toBe(false);
      } finally {
        await prisma.setting.update({ where: { key }, data: { value: before.value as number } });
      }
    });

    it('counts wrong PINs across failed requests and locks on the 5th (US-POS-03-AC4, US-POS-03-AC5)', async () => {
      const s = await newStudent({ balance: 100 });
      for (let left = PIN_MAX_ATTEMPTS - 1; left > 0; left--) {
        const err = await rejects(
          pos.charge(cashier.id, cart(s.cardCode, big(), '0000')),
          'PIN_INVALID',
        );
        expect(err.details).toEqual({ attemptsLeft: left });
      }
      await rejects(pos.charge(cashier.id, cart(s.cardCode, big(), '0000')), 'PIN_LOCKED');
      // Locked even with the right PIN.
      await rejects(pos.charge(cashier.id, cart(s.cardCode, big(), '1234')), 'PIN_LOCKED');
      expect((await pos.lookup(s.cardCode)).pinLocked).toBe(true);
      expect(await balance(s.studentId)).toBe(100);
    });

    it('shares the failure counter and 15-minute lockout between POS and kiosk (US-POS-03-AC5, US-KIO-01-AC4)', async () => {
      const s = await newStudent({ balance: 100 });
      const device = await kiosk.register('Shared PIN lockout test');
      const wrongPosPin = () => pos.charge(cashier.id, cart(s.cardCode, big(), '0000'));
      const wrongKioskPin = () => kiosk.signIn(device.id, { cardCode: s.cardCode, pin: '0000' });

      expect((await rejects(wrongPosPin(), 'PIN_INVALID')).details).toEqual({ attemptsLeft: 4 });
      expect((await rejects(wrongKioskPin(), 'PIN_INVALID')).details).toEqual({ attemptsLeft: 3 });
      expect((await rejects(wrongPosPin(), 'PIN_INVALID')).details).toEqual({ attemptsLeft: 2 });
      expect((await rejects(wrongKioskPin(), 'PIN_INVALID')).details).toEqual({ attemptsLeft: 1 });

      const now = new Date();
      const unlockTime = now.getTime() + 15 * 60_000;
      const lastFailure = await rejects(
        kiosk.signIn(device.id, { cardCode: s.cardCode, pin: '0000' }, now),
        'PIN_LOCKED',
      );
      expect(lastFailure.details).toEqual({ lockedUntil: new Date(unlockTime).toISOString() });

      const posLocked = await rejects(
        pos.charge(cashier.id, cart(s.cardCode, big(), '1234')),
        'PIN_LOCKED',
      );
      expect(posLocked.details).toEqual(lastFailure.details);
      expect(await balance(s.studentId)).toBe(100);
      expect(await prisma.order.count({ where: { studentId: s.studentId } })).toBe(0);

      const correctPin = { cardCode: s.cardCode, pin: '1234' };
      await rejects(kiosk.signIn(device.id, correctPin, new Date(unlockTime - 1)), 'PIN_LOCKED');
      const session = await kiosk.signIn(device.id, correctPin, new Date(unlockTime));
      expect(session.sessionToken).toEqual(expect.any(String));
    });
  });

  describe('void and today (FR-POS-07, FR-POS-08)', () => {
    it('returns the credits once; only the own cashier or a manager may void (US-POS-05-AC2, US-POS-05-AC3, US-POS-05-AC4, US-MGR-03-AC1)', async () => {
      const s = await newStudent({ balance: 100 });
      const { order } = await pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]]));

      await rejects(pos.void(otherCashier, order.id, 'x'), 'FORBIDDEN');
      const voided = await pos.void(cashier, order.id, 'Nhầm món');
      expect(voided).toMatchObject({
        status: 'VOIDED',
        voidReason: 'Nhầm món',
        voidedById: cashier.id,
      });
      expect(await balance(s.studentId)).toBe(100);
      await rejects(pos.void(manager, order.id, 'again'), 'ORDER_ALREADY_VOIDED');

      const other = await pos.charge(cashier.id, cart(s.cardCode, [[water, 1]]));
      await pos.void(manager, other.order.id, 'Quản lý hủy');
      expect(await balance(s.studentId)).toBe(100);
    });

    it('refuses a void after midnight (BR-10) (US-POS-05-AC5, US-MGR-03-AC2)', async () => {
      const s = await newStudent({ balance: 100 });
      const { order } = await pos.charge(cashier.id, cart(s.cardCode, [[water, 1]]));
      const tomorrow = new Date(Date.now() + DAY_MS);
      for (const user of [cashier, manager]) {
        await rejects(pos.void(user, order.id, 'late', tomorrow), 'VOID_NOT_ALLOWED');
      }
      expect(await balance(s.studentId)).toBe(95);
    });

    it("lists a cashier's own orders, and everyone's for a manager (US-POS-05-AC1, US-MGR-03-AC4)", async () => {
      const s = await newStudent({ balance: 100 });
      const mine = await pos.charge(cashier.id, cart(s.cardCode, [[water, 1]]));
      const theirs = await pos.charge(otherCashier.id, cart(s.cardCode, [[water, 1]]));

      const own = (await pos.today(cashier)).map((o) => o.id);
      expect(own).toContain(mine.order.id);
      expect(own).not.toContain(theirs.order.id);
      expect((await pos.today(manager)).map((o) => o.id)).toEqual(
        expect.arrayContaining([mine.order.id, theirs.order.id]),
      );
    });
  });

  it('alerts the parents once when the balance drops below the threshold, re-arms after (US-PAR-07-AC2, US-PAR-07-AC3, US-PAR-07-AC4)', async () => {
    const s = await newStudent({ balance: 60, lowBalance: 30 });
    const alerts = await linkParent(s.studentId);

    const first = await pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]])); // 30, not below
    expect(await alerts()).toBe(0);
    await pos.charge(cashier.id, cart(s.cardCode, [[water, 1]])); // 25
    await pos.charge(cashier.id, cart(s.cardCode, [[water, 1]])); // 20
    expect(await alerts()).toBe(1);

    await pos.void(cashier, first.order.id, 'x'); // 50, re-armed
    await pos.charge(cashier.id, cart(s.cardCode, [[rice, 1]])); // 20
    expect(await alerts()).toBe(2);
  });

  it('re-arms the alert when an adjustment brings the balance back to the threshold, and sends none for the adjustment (US-PAR-07-AC4)', async () => {
    const s = await newStudent({ balance: 50, lowBalance: 30 });
    const alerts = await linkParent(s.studentId);
    const adjust = (amountCredits: number) =>
      finance.adjust(manager.id, { studentId: s.studentId, amountCredits, reason: 'x' });
    const buyWater = (quantity: number) =>
      pos.charge(cashier.id, cart(s.cardCode, [[water, quantity]]));

    await buyWater(8); // 10
    expect(await alerts()).toBe(1);
    await adjust(19); // 29, still below: not re-armed
    await buyWater(1); // 24
    expect(await alerts()).toBe(1);

    await adjust(6); // 30, re-armed
    await buyWater(1); // 25
    expect(await alerts()).toBe(2);

    await adjust(5); // 30, re-armed
    await adjust(-5); // 25, but not by a purchase
    expect(await alerts()).toBe(2);
  });

  it('sends no alert for a top-up or a void that leaves the balance below the threshold, and a top-up re-arms (US-PAR-07-AC2, US-PAR-07-AC4)', async () => {
    const s = await newStudent({ balance: 50, lowBalance: 30 });
    const alerts = await linkParent(s.studentId);
    const topUp = (amountCredits: number) =>
      topups.cash(manager.id, { studentId: s.studentId, amountCredits });
    const buyWater = () => pos.charge(cashier.id, cart(s.cardCode, [[water, 1]]));

    const { order } = await buyWater(); // 45
    const reason = 'x';
    await finance.adjust(manager.id, { studentId: s.studentId, amountCredits: -30, reason }); // 15
    await pos.void(cashier, order.id, reason); // 20
    expect(await alerts()).toBe(0);
    await topUp(5); // 25
    expect(await alerts()).toBe(0);

    await topUp(5); // 30
    await buyWater(); // 25
    expect(await alerts()).toBe(1);
    await topUp(5); // 30, re-armed
    await buyWater(); // 25
    expect(await alerts()).toBe(2);
  });

  it.each(['a refund', 'an adjustment'])(
    'sends no alert for a purchase when %s already took the balance below the threshold (US-PAR-07-AC2)',
    async (cause) => {
      const s = await newStudent({ balance: 50, lowBalance: 30 });
      const alerts = await linkParent(s.studentId);
      const { studentId } = s;
      const buyWater = () => pos.charge(cashier.id, cart(s.cardCode, [[water, 1]]));

      await (cause === 'a refund'
        ? finance.refund(manager.id, { studentId, amountCredits: 30, method: 'CASH' })
        : finance.adjust(manager.id, { studentId, amountCredits: -30, reason: 'x' })); // 20
      await buyWater(); // 15, crosses nothing
      expect(await alerts()).toBe(0);

      await finance.adjust(manager.id, { studentId, amountCredits: 15, reason: 'x' }); // 30
      await buyWater(); // 25, crosses
      expect(await alerts()).toBe(1);
    },
  );

  // B11, NFR-REL-01: the wallet row lock serialises charges, so none sees a stale balance or spend.
  describe('20 parallel charges at one wallet', () => {
    it.each([
      { limit: 'balance', opts: { balance: 100 }, code: 'INSUFFICIENT_BALANCE', left: 0 },
      {
        limit: 'daily limit',
        opts: { balance: 200, dailyLimit: 50 },
        code: 'DAILY_LIMIT_REACHED',
        left: 150,
      },
    ])(
      'stop exactly at the $limit and keep balance == ledger sum (US-POS-04-AC3, US-POS-04-AC8)',
      async ({ opts, code, left }) => {
        const s = await newStudent(opts);
        // 10 credits each: 10 fit in a balance of 100, 5 fit in a daily limit of 50.
        const results = await Promise.allSettled(
          Array.from({ length: 20 }, () => pos.charge(cashier.id, cart(s.cardCode, [[water, 2]]))),
        );

        const ok = results.filter((r) => r.status === 'fulfilled');
        const failed = results.filter((r) => r.status === 'rejected');
        expect(ok).toHaveLength((opts.balance - left) / 10);
        for (const r of failed) expect((r.reason as AppError).code).toBe(code);

        // Every success saw a different, strictly decreasing balance.
        const after = ok.map((r) => r.value.balanceAfter).sort((a, b) => b - a);
        expect(new Set(after).size).toBe(ok.length);
        expect(after.at(-1)).toBe(left);

        const wallet = await prisma.wallet.findUniqueOrThrow({ where: { studentId: s.studentId } });
        const { _sum } = await prisma.ledgerEntry.aggregate({
          where: { walletId: wallet.id },
          _sum: { amountCredits: true },
        });
        expect(wallet.balanceCredits).toBe(left);
        expect(_sum.amountCredits).toBe(left);
        expect(await prisma.order.count({ where: { studentId: s.studentId } })).toBe(ok.length);
      },
    );
  });
});
