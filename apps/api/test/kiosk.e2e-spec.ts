import { LedgerType, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { hashSecret } from '../src/common/utils/hash';
import { walletService as wallets } from '../src/modules/wallet/wallet.service';
import { prisma } from '../src/prisma';

// FR-KIO-01/02/04/05/06 and FR-ADM-06 over HTTP. Sign-in is throttled to 5/min per IP,
// so this file signs in at most 4 times.
describe('Kiosk (UC-10)', () => {
  const app = createApp();
  let adminToken: string;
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

  async function signIn(deviceKey: string, pin = '1234') {
    return request(app)
      .post('/api/v1/kiosk/sessions')
      .set('X-Kiosk-Key', deviceKey)
      .send({ cardCode, pin });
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

  it('keeps the device key out of the audit log', async () => {
    const device = await registerDevice();
    expect(device.deviceKey).toEqual(expect.any(String));

    const stored = await prisma.kioskDevice.findUniqueOrThrow({ where: { id: device.id } });
    expect(stored.keyHash).not.toBe(device.deviceKey);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'KIOSK_REGISTERED', entityId: device.id },
    });
    expect(audit.after).toEqual({ id: device.id, name: device.name });
  });

  it('rejects calls without a registered device key', async () => {
    const missing = await request(app).post('/api/v1/kiosk/cards/identify').send({ cardCode });
    expect([missing.status, code(missing)]).toEqual([401, 'KIOSK_UNKNOWN']);

    const wrong = await request(app)
      .post('/api/v1/kiosk/cards/identify')
      .set('X-Kiosk-Key', 'not-a-key')
      .send({ cardCode });
    expect([wrong.status, code(wrong)]).toEqual([401, 'KIOSK_UNKNOWN']);
  });

  it('identifies the card, signs in with the PIN and shows the home screen', async () => {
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

  it('rejects an expired session', async () => {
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

  it('lists devices and revokes one, ending its sessions', async () => {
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
