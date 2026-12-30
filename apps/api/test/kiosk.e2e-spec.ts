import { LedgerType, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { hashSecret } from '../src/common/utils/hash';
import { kioskService } from '../src/modules/kiosk/kiosk.service';
import { walletService as wallets } from '../src/modules/wallet/wallet.service';
import { prisma } from '../src/prisma';

// FR-KIO-01/02/04/05/06 and FR-ADM-06 over HTTP.
describe('Kiosk (UC-10)', () => {
  const app = createApp();
  let adminToken: string;
  let adminId: string;
  let studentId: string;
  let cardCode: string;

  const admin = () => ({ Authorization: `Bearer ${adminToken}` });
  const code = (res: request.Response) => res.body.error?.code;

  async function registerDevice(name = 'Kiosk test') {
    const res = await request(app)
      .post('/api/v1/admin/kiosk-devices')
      .set(admin())
      .send({ name })
      .expect(201);
    return res.body as { id: string; name: string; deviceKey: string };
  }

  async function signIn(deviceKey: string, pin = '1234', card = cardCode) {
    return request(app)
      .post('/api/v1/kiosk/sessions')
      .set('X-Kiosk-Key', deviceKey)
      .send({ cardCode: card, pin });
  }

  /** The card of a new student whose PIN is 1234. */
  async function newCard() {
    const student = await prisma.student.create({
      data: {
        studentCode: `K${randomUUID().slice(0, 8)}`,
        fullName: 'Học sinh xếp hàng',
        className: '7B',
        pinHash: await hashSecret('1234'),
        wallet: { create: {} },
      },
    });
    const card = await prisma.card.create({
      data: { studentId: student.id, code: `C${randomUUID()}`, issuedById: adminId },
    });
    return card.code;
  }

  beforeAll(async () => {
    const password = 'Admin-test-1';
    // Staff other than cashiers sign in by email.
    const email = `kiosk-admin-${randomUUID()}@test.local`;
    const adminUser = await prisma.user.create({
      data: {
        email,
        fullName: 'Kiosk Test Admin',
        role: Role.ADMIN,
        passwordHash: await hashSecret(password),
      },
    });
    adminId = adminUser.id;
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: email, password })
      .expect(200);
    adminToken = login.body.accessToken;

    const student = await prisma.student.create({
      data: {
        studentCode: `K${randomUUID().slice(0, 8)}`,
        fullName: 'Học sinh kiosk',
        className: '7B',
        pinHash: await hashSecret('1234'),
        dailyLimitCredits: 60,
        wallet: { create: {} },
      },
    });
    studentId = student.id;
    cardCode = (
      await prisma.card.create({
        data: { studentId, code: `C${randomUUID()}`, issuedById: adminUser.id },
      })
    ).code;
    await prisma.$transaction((tx) =>
      wallets.credit(tx, {
        studentId,
        amountCredits: 100,
        type: LedgerType.TOPUP_CASH,
        refType: 'TOP_UP',
        refId: randomUUID(),
      }),
    );
    await prisma.creditRequest.create({
      data: { studentId, amountCredits: 20, expiresAt: new Date(Date.now() + 7 * 86_400_000) },
    });
  });

  afterAll(() => prisma.$disconnect());

  it('keeps the device key out of the audit log (US-ADM-07-AC1)', async () => {
    const device = await registerDevice();
    expect(device.deviceKey).toEqual(expect.any(String));

    const stored = await prisma.kioskDevice.findUniqueOrThrow({ where: { id: device.id } });
    expect(stored.keyHash).not.toBe(device.deviceKey);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'KIOSK_REGISTERED', entityId: device.id },
    });
    expect(audit.after).toEqual({ id: device.id, name: device.name });
  });

  it('rejects calls without a registered device key (US-KIO-01-AC5)', async () => {
    const missing = await request(app).post('/api/v1/kiosk/cards/identify').send({ cardCode });
    expect([missing.status, code(missing)]).toEqual([401, 'KIOSK_UNKNOWN']);

    const wrong = await request(app)
      .post('/api/v1/kiosk/cards/identify')
      .set('X-Kiosk-Key', 'not-a-key')
      .send({ cardCode });
    expect([wrong.status, code(wrong)]).toEqual([401, 'KIOSK_UNKNOWN']);
  });

  it('identifies the card, signs in with the PIN and shows the home screen (US-KIO-01-AC1, US-KIO-02-AC1, US-KIO-05-AC2)', async () => {
    const { deviceKey } = await registerDevice();

    const card = await request(app)
      .post('/api/v1/kiosk/cards/identify')
      .set('X-Kiosk-Key', deviceKey)
      .send({ cardCode })
      .expect(200);
    expect(card.body).toEqual({
      fullName: 'Học sinh kiosk',
      className: '7B',
      photoUrl: null,
      pinLockedUntil: null,
      hasPin: true,
    });

    const wrongPin = await signIn(deviceKey, '0000');
    expect([wrongPin.status, code(wrongPin)]).toEqual([422, 'PIN_INVALID']);

    const session = await signIn(deviceKey);
    expect(session.status).toBe(201);
    const token: string = session.body.sessionToken;

    const me = await request(app)
      .get('/api/v1/kiosk/me')
      .set('X-Kiosk-Key', deviceKey)
      .set('X-Kiosk-Session', token)
      .expect(200);
    expect(me.body).toMatchObject({
      studentId,
      balanceCredits: 100,
      spentTodayCredits: 0,
      dailyLimitCredits: 60,
      requestsSentToday: 1,
      maxRequestsPerDay: 3,
      hasLinkedParent: false,
    });
    expect(me.body.transactions).toHaveLength(1);
    expect(me.body.transactions[0]).toMatchObject({ type: 'TOPUP_CASH', amountCredits: 100 });
    expect(me.body.requests).toHaveLength(1);

    // Activity slides the 2-minute window forward.
    const row = await prisma.kioskSession.findFirstOrThrow({ where: { studentId } });
    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(
      new Date(session.body.expiresAt).getTime(),
    );

    // The token is bound to the kiosk that created it.
    const other = await registerDevice('Other kiosk');
    const stolen = await request(app)
      .get('/api/v1/kiosk/me')
      .set('X-Kiosk-Key', other.deviceKey)
      .set('X-Kiosk-Session', token);
    expect([stolen.status, code(stolen)]).toEqual([401, 'KIOSK_SESSION_EXPIRED']);

    await request(app)
      .delete('/api/v1/kiosk/sessions/current')
      .set('X-Kiosk-Key', deviceKey)
      .set('X-Kiosk-Session', token)
      .expect(204);
    const after = await request(app)
      .get('/api/v1/kiosk/me')
      .set('X-Kiosk-Key', deviceKey)
      .set('X-Kiosk-Session', token);
    expect([after.status, code(after)]).toEqual([401, 'KIOSK_SESSION_EXPIRED']);
  });

  it('lets a queue of students sign in one after another, however many (NFR-SEC-07-AC3)', async () => {
    const { deviceKey } = await registerDevice('Busy kiosk');
    for (let student = 1; student <= 7; student++) {
      const res = await signIn(deviceKey, '1234', await newCard());
      expect([student, res.status, code(res)]).toEqual([student, 201, undefined]);
    }
  });

  it('stops a kiosk after 5 refused PINs in a minute, but not the kiosk next to it (NFR-SEC-07-AC2, NFR-SEC-07-AC4)', async () => {
    const { deviceKey } = await registerDevice('Guessed kiosk');
    const next = await registerDevice('Kiosk next to it');
    // A right PIN in between neither uses up a try nor gives one back.
    for (const pin of ['0000', '0000', '1234', '0000', '0000', '0000']) {
      const res = await signIn(deviceKey, pin, await newCard());
      expect(res.status).toBe(pin === '1234' ? 201 : 422);
    }

    const card = await newCard();
    const blocked = await signIn(deviceKey, '1234', card);
    expect([blocked.status, code(blocked)]).toEqual([429, 'RATE_LIMITED']);
    expect((await signIn(next.deviceKey, '1234', card)).status).toBe(201);
  });

  it('shows the last 10 transactions and the requests of the last 7 days (US-KIO-02-AC2, US-KIO-04-AC1)', async () => {
    const student = await prisma.student.create({
      data: {
        studentCode: `K${randomUUID().slice(0, 8)}`,
        fullName: 'Học sinh nhiều giao dịch',
        className: '7B',
        wallet: { create: {} },
      },
    });
    for (let amountCredits = 1; amountCredits <= 11; amountCredits++) {
      await prisma.$transaction((tx) =>
        wallets.credit(tx, {
          studentId: student.id,
          amountCredits,
          type: LedgerType.TOPUP_CASH,
          refType: 'TOP_UP',
          refId: randomUUID(),
        }),
      );
    }
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86_400_000);
    await prisma.creditRequest.createMany({
      data: [
        { createdAt: daysAgo(6), status: 'DECLINED' as const, declineReason: 'Đã đủ xu' },
        { createdAt: daysAgo(8), status: 'EXPIRED' as const },
      ].map((r) => ({ ...r, studentId: student.id, amountCredits: 20, expiresAt: daysAgo(0) })),
    });

    const me = await kioskService.me(student.id, new Date(now));

    expect(me.transactions.map((t) => t.amountCredits)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
    expect(me.requests).toHaveLength(1);
    expect(me.requests[0]).toMatchObject({ status: 'DECLINED', declineReason: 'Đã đủ xu' });
  });

  it('rejects an expired session (US-KIO-05-AC3)', async () => {
    const { deviceKey } = await registerDevice();
    const session = await signIn(deviceKey);
    expect(session.status).toBe(201);
    await prisma.kioskSession.updateMany({
      where: { studentId, endedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await request(app)
      .get('/api/v1/kiosk/me')
      .set('X-Kiosk-Key', deviceKey)
      .set('X-Kiosk-Session', session.body.sessionToken);
    expect([res.status, code(res)]).toEqual([401, 'KIOSK_SESSION_EXPIRED']);
  });

  it('lists devices and revokes one, ending its sessions (US-ADM-07-AC2, US-KIO-01-AC5)', async () => {
    const device = await registerDevice('To revoke');
    expect((await signIn(device.deviceKey)).status).toBe(201);

    const list = await request(app).get('/api/v1/admin/kiosk-devices').set(admin()).expect(200);
    const listed = list.body.find((d: { id: string }) => d.id === device.id);
    expect(listed).toMatchObject({ name: 'To revoke', active: true });
    expect(listed.lastSeenAt).not.toBeNull();
    expect(listed).not.toHaveProperty('keyHash');

    await request(app).delete(`/api/v1/admin/kiosk-devices/${device.id}`).set(admin()).expect(204);

    const open = await prisma.kioskSession.count({
      where: { deviceId: device.id, endedAt: null },
    });
    expect(open).toBe(0);
    const res = await request(app)
      .post('/api/v1/kiosk/cards/identify')
      .set('X-Kiosk-Key', device.deviceKey)
      .send({ cardCode });
    expect([res.status, code(res)]).toEqual([401, 'KIOSK_UNKNOWN']);

    await request(app)
      .delete(`/api/v1/admin/kiosk-devices/${randomUUID()}`)
      .set(admin())
      .expect(404);
  });
});
