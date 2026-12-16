import { LedgerType } from '@prisma/client';
import type { Role } from '@schoolcoin/types';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { ledgerService } from '../src/modules/wallet/ledger.service';
import { mailService } from '../src/modules/notifications/mail.service';
import { prisma } from '../src/prisma';

// UC-15 / FR-TOP-07 (assign or ignore an unmatched transfer), UC-16 / FR-RFD-01 (refunds),
// BR-06 (top-ups paid with the wrong amount) and BR-10 (adjustments).
describe('Unmatched payments and refunds', () => {
  // No real SMTP: its DNS lookup can outlast the test timeout.
  beforeAll(() => jest.spyOn(mailService, 'send').mockResolvedValue(undefined));
  const app = createApp();
  let accountantToken: string;
  let parentToken: string;
  let studentId: string;
  let sepayId = Date.now() + 5_000_000;

  const tokenFor = (id: string, email: string, role: Role) =>
    jwt.sign({ sub: id, email, role }, config.jwt.accessSecret, { expiresIn: '5m' });
  const asAccountant = () => ({ Authorization: `Bearer ${accountantToken}` });
  const asParent = () => ({ Authorization: `Bearer ${parentToken}` });

  beforeAll(async () => {
    const link = await prisma.parentStudent.findFirstOrThrow({ include: { parent: true } });
    parentToken = tokenFor(link.parentId, link.parent.email ?? '', 'PARENT');
    studentId = link.studentId;
    const accountant = await prisma.user.findFirstOrThrow({ where: { role: 'ACCOUNTANT' } });
    accountantToken = tokenFor(accountant.id, accountant.email ?? '', 'ACCOUNTANT');
  });

  afterAll(() => prisma.$disconnect());

  async function balance() {
    return (await prisma.wallet.findUniqueOrThrow({ where: { studentId } })).balanceCredits;
  }

  /** A transfer with no payment code: the webhook stores it UNMATCHED. */
  async function unmatched(transferAmount: number, content = 'tien an trua cho con') {
    const id = ++sepayId;
    await request(app)
      .post('/api/v1/webhooks/sepay')
      .set({ Authorization: `Apikey ${config.sepay.webhookKey}` })
      .send({
        id,
        gateway: 'Vietcombank',
        transactionDate: '2026-03-25 14:02:37',
        accountNumber: '0123499999',
        content,
        transferType: 'in',
        transferAmount,
        accumulated: 0,
        referenceCode: `REF${id}`,
      })
      .expect(200);
    return String(id);
  }

  const assign = (id: string, body: object) =>
    request(app)
      .post(`/api/v1/admin/sepay-transactions/${id}/assign`)
      .set(asAccountant())
      .send(body);
  const ignore = (id: string, body: object) =>
    request(app)
      .post(`/api/v1/admin/sepay-transactions/${id}/ignore`)
      .set(asAccountant())
      .send(body);
  const refund = (body: object) =>
    request(app).post('/api/v1/admin/refunds').set(asAccountant()).send(body);

  describe('FR-TOP-07', () => {
    it('assigns an unmatched transfer: credits ⌊VND/1000⌋, RESOLVED, names the student (US-ACC-02-AC2)', async () => {
      const before = await balance();
      const id = await unmatched(45_600);

      const res = await assign(id, { studentId, note: 'Phụ huynh quên ghi mã' }).expect(200);

      expect(res.body).toMatchObject({
        id,
        status: 'RESOLVED',
        studentId,
        creditedCredits: 45,
        remainderVnd: 600,
        resolutionNote: 'Phụ huynh quên ghi mã',
      });
      expect(res.body.studentName).toEqual(expect.any(String));
      expect(res.body.resolvedByName).toEqual(expect.any(String));
      expect(await balance()).toBe(before + 45);

      const posting = await prisma.ledgerTransaction.findUniqueOrThrow({
        where: {
          type_refType_refId: { type: LedgerType.TOPUP_SEPAY, refType: 'SEPAY_TX', refId: id },
        },
        include: { entries: { include: { wallet: { select: { kind: true } } } } },
      });
      expect(posting.entries.map((e) => [e.wallet.kind, e.amountCredits]).sort()).toEqual([
        ['BANK', -45],
        ['STUDENT', 45],
      ]);
      const audit = await prisma.auditLog.findFirst({
        where: { action: 'SEPAY_TX_ASSIGNED', entityId: id },
      });
      expect(audit).not.toBeNull();

      const listed = await request(app)
        .get('/api/v1/admin/sepay-transactions?status=RESOLVED&pageSize=100')
        .set(asAccountant())
        .expect(200);
      expect(listed.body.items).toContainEqual(expect.objectContaining({ id, studentId }));
    });

    it('resolves a transfer once, even when two accountants act at the same moment (US-ACC-02-AC4)', async () => {
      const before = await balance();
      const id = await unmatched(20_000);

      const results = await Promise.all([assign(id, { studentId }), assign(id, { studentId })]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const loser = results.find((r) => r.status === 409);
      expect(loser?.body.error.code).toBe('PAYMENT_ALREADY_RESOLVED');
      expect(await balance()).toBe(before + 20);
      await ignore(id, { reason: 'trùng' }).expect(409);
    });

    it('ignores a transfer with a reason and leaves every wallet alone (US-ACC-02-AC3)', async () => {
      const before = await balance();
      const id = await unmatched(30_000);

      const res = await ignore(id, { reason: 'Chuyển nhầm, đã trả lại' }).expect(200);

      expect(res.body).toMatchObject({
        id,
        status: 'IGNORED',
        resolutionNote: 'Chuyển nhầm, đã trả lại',
      });
      expect(await balance()).toBe(before);
      await assign(id, { studentId }).expect(409);
      await ignore(await unmatched(1_000), { reason: '   ' }).expect(400);
    });

    it('refuses matched transfers, unknown ids, bad ids and other roles', async () => {
      await assign('999999999999', { studentId }).expect(404);
      await assign('not-a-number', { studentId }).expect(400);
      const id = await unmatched(5_000);
      await assign(id, { studentId: '00000000-0000-4000-8000-000000000000' }).expect(404);
      await request(app)
        .post(`/api/v1/admin/sepay-transactions/${id}/assign`)
        .set(asParent())
        .send({ studentId })
        .expect(403);
    });
  });

  describe('FR-RFD-01', () => {
    it('refunds cash out of the office and bank transfers out of the bank (US-ACC-04-AC1)', async () => {
      const before = await balance();
      await assign(await unmatched(60_000), { studentId }).expect(200);

      const cash = await refund({
        studentId,
        amountCredits: 25,
        method: 'CASH',
        note: 'Chuyển trường',
      }).expect(201);
      const bank = await refund({ studentId, amountCredits: 10, method: 'BANK_TRANSFER' }).expect(
        201,
      );

      expect(cash.body).toMatchObject({
        studentId,
        amountCredits: 25,
        method: 'CASH',
        note: 'Chuyển trường',
      });
      expect(bank.body).toMatchObject({ amountCredits: 10, method: 'BANK_TRANSFER', note: null });
      expect(cash.body.createdByName).toEqual(expect.any(String));
      expect(await balance()).toBe(before + 60 - 35);

      const kinds = async (refId: string) =>
        (
          await prisma.ledgerTransaction.findUniqueOrThrow({
            where: { type_refType_refId: { type: LedgerType.REFUND, refType: 'REFUND', refId } },
            include: { entries: { include: { wallet: { select: { kind: true } } } } },
          })
        ).entries
          .map((e) => [e.wallet.kind, e.amountCredits])
          .sort();
      expect(await kinds(cash.body.id)).toEqual([
        ['CASH_OFFICE', 25],
        ['STUDENT', -25],
      ]);
      expect(await kinds(bank.body.id)).toEqual([
        ['BANK', 10],
        ['STUDENT', -10],
      ]);

      const list = await request(app).get('/api/v1/admin/refunds').set(asAccountant()).expect(200);
      expect(list.body[0]).toMatchObject({ id: bank.body.id });
      expect(list.body[1]).toMatchObject({ id: cash.body.id });
    });

    it('never takes a balance below 0 and keeps nothing of a refused refund (US-ACC-04-AC2, US-ACC-04-AC3)', async () => {
      const before = await balance();
      const refundsBefore = await prisma.refund.count();

      const res = await refund({ studentId, amountCredits: before + 1, method: 'CASH' }).expect(
        422,
      );

      expect(res.body.error).toMatchObject({
        code: 'REFUND_EXCEEDS_BALANCE',
        details: { balance: before },
      });
      expect(await balance()).toBe(before);
      expect(await prisma.refund.count()).toBe(refundsBefore);
      await refund({ studentId, amountCredits: 0, method: 'CASH' }).expect(400);
      await refund({ studentId, amountCredits: 5, method: 'CHEQUE' }).expect(400);
      await request(app)
        .post('/api/v1/admin/refunds')
        .set(asParent())
        .send({ studentId, amountCredits: 1, method: 'CASH' })
        .expect(403);
    });
  });

  describe('BR-06', () => {
    /** A parent's top-up for `credits`, paid by a transfer of `transferAmount` VND. */
    async function paidTopUp(credits: number, transferAmount: number) {
      const res = await request(app)
        .post('/api/v1/parent/topups')
        .set(asParent())
        .send({ studentId, amountCredits: credits })
        .expect(201);
      await unmatched(transferAmount, `NAP ${res.body.paymentCode}`);
      return res.body.id as string;
    }
    const reviewList = () =>
      request(app).get('/api/v1/admin/topups/review').set(asAccountant()).expect(200);

    it('lists only mismatched top-ups, with the amount received, until marked reviewed (US-ACC-03-AC1, US-ACC-03-AC2, US-ACC-03-AC3)', async () => {
      const exact = await paidTopUp(10, 10_000);
      const short = await paidTopUp(20, 15_500);

      const list = await reviewList();
      const ids = list.body.map((t: { id: string }) => t.id);
      expect(ids).toContain(short);
      expect(ids).not.toContain(exact);
      expect(list.body.find((t: { id: string }) => t.id === short)).toMatchObject({
        status: 'PAID',
        needsReview: true,
        amountVnd: 20_000,
        transferAmountVnd: 15_500,
        remainderVnd: 500,
      });

      const done = await request(app)
        .post(`/api/v1/admin/topups/${short}/reviewed`)
        .set(asAccountant())
        .expect(200);
      expect(done.body).toMatchObject({ id: short, needsReview: false });
      expect((await reviewList()).body.map((t: { id: string }) => t.id)).not.toContain(short);
    });

    it('refuses unknown top-ups and other roles', async () => {
      await request(app)
        .post('/api/v1/admin/topups/00000000-0000-4000-8000-000000000000/reviewed')
        .set(asAccountant())
        .expect(404);
      await request(app).get('/api/v1/admin/topups/review').set(asParent()).expect(403);
    });
  });

  describe('BR-10', () => {
    const adjust = (body: object) =>
      request(app).post('/api/v1/admin/adjustments').set(asAccountant()).send(body);

    it('adds and removes credits against the ADJUSTMENT wallet and lists them (US-ACC-05-AC1)', async () => {
      const before = await balance();
      const up = await adjust({ studentId, amountCredits: 7, reason: 'Sửa lỗi hủy đơn' }).expect(
        201,
      );
      const down = await adjust({ studentId, amountCredits: -3, reason: 'Cộng nhầm' }).expect(201);

      expect(up.body).toMatchObject({ studentId, amountCredits: 7, reason: 'Sửa lỗi hủy đơn' });
      expect(down.body).toMatchObject({ studentId, amountCredits: -3, reason: 'Cộng nhầm' });
      expect(up.body.studentName).toEqual(expect.any(String));
      expect(up.body.createdByName).toEqual(expect.any(String));
      expect(await balance()).toBe(before + 4);

      const legs = await prisma.ledgerTransaction.findUniqueOrThrow({
        where: {
          type_refType_refId: {
            type: LedgerType.ADJUSTMENT,
            refType: 'ADJUSTMENT',
            refId: down.body.id,
          },
        },
        include: { entries: { include: { wallet: { select: { kind: true } } } } },
      });
      expect(legs.entries.map((e) => [e.wallet.kind, e.amountCredits]).sort()).toEqual([
        ['ADJUSTMENT', 3],
        ['STUDENT', -3],
      ]);

      const list = await request(app)
        .get('/api/v1/admin/adjustments')
        .set(asAccountant())
        .expect(200);
      expect(list.body[0]).toMatchObject({ id: down.body.id, amountCredits: -3 });
      expect(list.body[1]).toMatchObject({ id: up.body.id, amountCredits: 7 });
    });

    it('never takes a balance below 0 and validates the input (US-ACC-05-AC2, US-ACC-05-AC3)', async () => {
      const before = await balance();
      const res = await adjust({ studentId, amountCredits: -(before + 1), reason: 'x' }).expect(
        422,
      );
      expect(res.body.error).toMatchObject({
        code: 'ADJUSTMENT_NEGATIVE_BALANCE',
        details: { balance: before },
      });
      expect(await balance()).toBe(before);
      await adjust({ studentId, amountCredits: 0, reason: 'x' }).expect(400);
      await adjust({ studentId, amountCredits: 1.5, reason: 'x' }).expect(400);
      await adjust({ studentId, amountCredits: 1, reason: '  ' }).expect(400);
      await adjust({
        studentId: '00000000-0000-4000-8000-000000000000',
        amountCredits: 1,
        reason: 'x',
      }).expect(404);
      await request(app)
        .post('/api/v1/admin/adjustments')
        .set(asParent())
        .send({ studentId, amountCredits: 1, reason: 'x' })
        .expect(403);
    });
  });

  it('keeps the books balanced after all of the above', async () => {
    await expect(ledgerService.checkConsistency()).resolves.toEqual({
      walletMismatches: [],
      unbalancedTransactionIds: [],
      totalCredits: 0,
    });
  });
});
