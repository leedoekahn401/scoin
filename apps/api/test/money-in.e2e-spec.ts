import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { LedgerType, TopUpStatus } from '@prisma/client';
import type { Role } from '@schoolcoin/types';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { jobsService } from '../src/modules/jobs/jobs.service';
import { ledgerService } from '../src/modules/wallet/ledger.service';
import { mailService } from '../src/modules/notifications/mail.service';
import { prisma } from '../src/prisma';

// BE-1 sprint 1–2: SePay webhook (FR-TOP-03, 04), live status (FR-TOP-05), unmatched list
// (FR-TOP-06), cash top-up (FR-TOP-08), expiry (FR-TOP-09) and the parent's list (FR-TOP-10).
describe('Money in: SePay webhook, SSE, expiry, cash', () => {
  // No real SMTP: its DNS lookup can outlast the test timeout.
  beforeAll(() => jest.spyOn(mailService, 'send').mockResolvedValue(undefined));
  const app = createApp();
  let server: Server;
  let base: string;
  let parentToken: string;
  let accountantToken: string;
  let studentId: string;
  let sepayId = Date.now();

  const tokenFor = (id: string, email: string, role: Role) =>
    jwt.sign({ sub: id, email, role }, config.jwt.accessSecret, { expiresIn: '5m' });
  const asParent = () => ({ Authorization: `Bearer ${parentToken}` });
  const asAccountant = () => ({ Authorization: `Bearer ${accountantToken}` });
  const sepayKey = () => ({ Authorization: `Apikey ${config.sepay.webhookKey}` });

  beforeAll(async () => {
    const link = await prisma.parentStudent.findFirstOrThrow({ include: { parent: true } });
    parentToken = tokenFor(link.parentId, link.parent.email ?? '', 'PARENT');
    studentId = link.studentId;
    const accountant = await prisma.user.findFirstOrThrow({ where: { role: 'ACCOUNTANT' } });
    accountantToken = tokenFor(accountant.id, accountant.email ?? '', 'ACCOUNTANT');
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });

  afterAll(async () => {
    server.close();
    await prisma.$disconnect();
  });

  async function balance() {
    return (await prisma.wallet.findUniqueOrThrow({ where: { studentId } })).balanceCredits;
  }

  async function startTopUp(amountCredits: number) {
    const res = await request(app)
      .post('/api/v1/parent/topups')
      .set(asParent())
      .send({ studentId, amountCredits })
      .expect(201);
    return res.body as { id: string; paymentCode: string };
  }

  function webhook(fields: {
    transferAmount: number;
    content: string;
    id?: number;
    transferType?: 'in' | 'out';
  }) {
    return request(app)
      .post('/api/v1/webhooks/sepay')
      .set(sepayKey())
      .send({
        id: fields.id ?? ++sepayId,
        gateway: 'Vietcombank',
        transactionDate: '2026-03-25 14:02:37',
        accountNumber: '0123499999',
        code: null,
        content: fields.content,
        transferType: fields.transferType ?? 'in',
        transferAmount: fields.transferAmount,
        accumulated: 0,
        referenceCode: `REF${sepayId}`,
      });
  }

  /** Opens the parent's SSE stream and resolves with the raw text once the server closes it. */
  async function openStream(id: string) {
    const res = await fetch(`${base}/parent/topups/${id}/events`, { headers: asParent() });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    return res.text();
  }

  it('credits a SePay transfer once and answers {"success": true} (FR-TOP-03, 04, NFR-REL-03) (US-SYS-01-AC2, US-SYS-01-AC3)', async () => {
    const before = await balance();
    const { id, paymentCode } = await startTopUp(50);
    const transferId = ++sepayId;

    const first = await webhook({
      id: transferId,
      transferAmount: 50_000,
      content: `NAP ${paymentCode}`,
    }).expect(200);
    const again = await webhook({
      id: transferId,
      transferAmount: 50_000,
      content: `NAP ${paymentCode}`,
    }).expect(200);

    expect(first.body).toEqual({ success: true });
    expect(again.body).toEqual({ success: true });
    expect(await balance()).toBe(before + 50);
    expect(await prisma.topUp.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: TopUpStatus.PAID,
    });
    const tx = await prisma.sepayTransaction.findUniqueOrThrow({
      where: { id: BigInt(transferId) },
    });
    expect(tx).toMatchObject({ status: 'MATCHED', gateway: 'Vietcombank', topUpId: id });
    expect(tx.transactionDate.toISOString()).toBe('2026-03-25T07:02:37.000Z');
    expect(
      await prisma.notification.count({
        where: { type: 'TOPUP_PAID', data: { path: ['topUpId'], equals: id } },
      }),
    ).toBeGreaterThan(0);
  });

  it('rejects a webhook without the API key (US-SYS-01-AC1)', async () => {
    await request(app).post('/api/v1/webhooks/sepay').send({}).expect(401);
  });

  it('stores outgoing and code-less transfers without touching a wallet (US-SYS-01-AC5, US-SYS-01-AC6, US-ACC-02-AC1)', async () => {
    const before = await balance();
    const outId = ++sepayId;
    await webhook({
      id: outId,
      transferAmount: 10_000,
      content: 'phi dich vu',
      transferType: 'out',
    }).expect(200);
    const noCodeId = ++sepayId;
    await webhook({ id: noCodeId, transferAmount: 30_000, content: 'tien an' }).expect(200);

    expect(
      await prisma.sepayTransaction.findUniqueOrThrow({ where: { id: BigInt(outId) } }),
    ).toMatchObject({
      transferType: 'out',
      status: 'IGNORED',
    });

    const list = await request(app)
      .get('/api/v1/admin/sepay-transactions?status=UNMATCHED&pageSize=100')
      .set(asAccountant())
      .expect(200);
    const ids = (list.body.items as { id: string; status: string }[]).map((t) => t.id);
    expect(ids).toContain(String(noCodeId));
    expect(ids).not.toContain(String(outId));
    expect(list.body).toMatchObject({ page: 1, pageSize: 100 });
    expect((list.body.items as { status: string }[]).every((t) => t.status === 'UNMATCHED')).toBe(
      true,
    );

    await request(app).get('/api/v1/admin/sepay-transactions').set(asParent()).expect(403);
    expect(await balance()).toBe(before);
  });

  it('pushes PAID on the SSE stream when the transfer lands (FR-TOP-05) (US-PAR-03-AC5)', async () => {
    const { id, paymentCode } = await startTopUp(20);
    const stream = openStream(id);
    await new Promise((r) => setTimeout(r, 200));

    await webhook({ transferAmount: 20_000, content: paymentCode }).expect(200);

    const text = await stream;
    expect(text).toContain('event: PAID');
    expect(text).toContain(`"topUpId":"${id}"`);
    expect(text).toContain('"creditedCredits":20');
  });

  it('sends the final event at once to a stream opened after the payment', async () => {
    const { id, paymentCode } = await startTopUp(10);
    await webhook({ transferAmount: 10_000, content: paymentCode }).expect(200);

    expect(await openStream(id)).toContain('event: PAID');
  });

  it('expires unpaid top-ups and pushes EXPIRED (FR-TOP-09) (US-SYS-02-AC1)', async () => {
    const { id } = await startTopUp(15);
    await prisma.topUp.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const stream = openStream(id);
    await new Promise((r) => setTimeout(r, 200));

    expect(await jobsService.expireTopUps()).toContain(id);

    expect(await stream).toContain('event: EXPIRED');
    expect(await prisma.topUp.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: TopUpStatus.EXPIRED,
    });
    expect(await jobsService.expireTopUps()).not.toContain(id);
  });

  it('lists the parent’s recent top-ups, newest first (FR-TOP-10) (US-PAR-04-AC1, US-PAR-04-AC2)', async () => {
    const { id } = await startTopUp(12);

    const res = await request(app).get('/api/v1/parent/topups').set(asParent()).expect(200);

    const list = res.body as { id: string; studentId: string; createdAt: string }[];
    expect(list[0]?.id).toBe(id);
    expect(list.length).toBeLessThanOrEqual(30);
    const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    expect(list).toEqual(sorted);
    const { parentId } = await prisma.topUp.findUniqueOrThrow({ where: { id } });
    const children = await prisma.parentStudent.findMany({ where: { parentId } });
    const childIds = children.map((c) => c.studentId);
    expect(list.every((t) => childIds.includes(t.studentId))).toBe(true);
    expect(await prisma.topUp.count({ where: { studentId: { notIn: childIds } } })).not.toBe(0);
  });

  it('records a cash top-up with a receipt number (FR-TOP-08) (US-ACC-01-AC1, US-ACC-01-AC2, US-ACC-01-AC3)', async () => {
    const before = await balance();

    const res = await request(app)
      .post('/api/v1/admin/topups/cash')
      .set(asAccountant())
      .send({ studentId, amountCredits: 70, note: 'Nộp tại văn phòng' })
      .expect(201);

    expect(res.body).toMatchObject({
      studentId,
      amountCredits: 70,
      balanceAfter: before + 70,
      note: 'Nộp tại văn phòng',
    });
    expect(res.body.receiptNumber).toMatch(/^PT\d{8}$/);
    expect(await balance()).toBe(before + 70);
    const posting = await prisma.ledgerTransaction.findUniqueOrThrow({
      where: {
        type_refType_refId: {
          type: LedgerType.TOPUP_CASH,
          refType: 'TOP_UP',
          refId: res.body.receiptNumber,
        },
      },
      include: { entries: { include: { wallet: { select: { kind: true } } } } },
    });
    expect(posting.entries.map((e) => [e.wallet.kind, e.amountCredits]).sort()).toEqual([
      ['CASH_OFFICE', -70],
      ['STUDENT', 70],
    ]);

    await request(app)
      .post('/api/v1/admin/topups/cash')
      .set(asAccountant())
      .send({ studentId, amountCredits: 0 })
      .expect(400);
    await request(app)
      .post('/api/v1/admin/topups/cash')
      .set(asParent())
      .send({ studentId, amountCredits: 10 })
      .expect(403);
  });

  it("takes cash outside the range of parents' own top-ups, up to 100,000 credits (BR-07) (US-ACC-01-AC4)", async () => {
    const cash = (amountCredits: number) =>
      request(app)
        .post('/api/v1/admin/topups/cash')
        .set(asAccountant())
        .send({ studentId, amountCredits });
    const before = await balance();

    for (const amount of [1, 3_000, 100_000]) await cash(amount).expect(201);
    await cash(100_001).expect(400);

    expect(await balance()).toBe(before + 103_001);
  });

  it('keeps the books balanced after all of the above', async () => {
    await expect(ledgerService.checkConsistency()).resolves.toEqual({
      walletMismatches: [],
      unbalancedTransactionIds: [],
      totalCredits: 0,
    });
  });
});
