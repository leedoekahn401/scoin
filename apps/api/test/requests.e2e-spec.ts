import { Role, type Prisma } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { sha256 } from '../src/common/utils/codes';
import { jobsService } from '../src/modules/jobs/jobs.service';
import { mailService } from '../src/modules/notifications/mail.service';
import { requestsService } from '../src/modules/requests/requests.service';
import { prisma } from '../src/prisma';

// UC-11 with UC-06: the student asks at the kiosk, one of two linked parents answers.
describe('Credit requests (UC-11, UC-06)', () => {
  const app = createApp();
  const send = jest.spyOn(mailService, 'send').mockResolvedValue(undefined);
  let studentId: string;
  let lonelyId: string;
  let kiosk: Record<string, string>;
  let lonelyKiosk: Record<string, string>;
  let mom: { id: string; auth: Record<string, string> };
  let dad: { id: string; auth: Record<string, string> };
  let stranger: Record<string, string>;

  const code = (res: request.Response) => res.body.error?.code;

  async function createParent(name: string, emailPrefs?: Prisma.InputJsonObject) {
    const email = `req-${randomUUID()}@test.local`;
    const user = await prisma.user.create({
      data: { email, fullName: name, role: Role.PARENT, passwordHash: 'unused', emailPrefs },
    });
    const token = jwt.sign({ sub: user.id, email, role: 'PARENT' }, config.jwt.accessSecret, {
      expiresIn: '5m',
    });
    return { id: user.id, email, auth: { Authorization: `Bearer ${token}` } };
  }

  async function createStudent(name: string) {
    return prisma.student.create({
      data: {
        studentCode: `R${randomUUID().slice(0, 8)}`,
        fullName: name,
        className: '8A',
        wallet: { create: {} },
      },
    });
  }

  /** Signs the student in directly, so this file does not use the throttled PIN sign-in. */
  async function kioskHeaders(deviceId: string, deviceKey: string, sid: string) {
    const token = randomUUID();
    await prisma.kioskSession.create({
      data: {
        deviceId,
        studentId: sid,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    return { 'X-Kiosk-Key': deviceKey, 'X-Kiosk-Session': token };
  }

  const ask = (headers: Record<string, string>, body: object) =>
    request(app).post('/api/v1/kiosk/requests').set(headers).send(body);

  beforeAll(async () => {
    const student = await createStudent('Học sinh xin xu');
    studentId = student.id;
    mom = await createParent('Mẹ');
    dad = await createParent('Bố', {
      TOPUP_PAID: true,
      LOW_BALANCE: true,
      NEW_REQUEST: false,
      CARD_LOCKED: true,
    });
    stranger = (await createParent('Người lạ')).auth;
    await prisma.parentStudent.createMany({
      data: [
        { parentId: mom.id, studentId },
        { parentId: dad.id, studentId },
      ],
    });

    const deviceKey = randomUUID();
    const device = await prisma.kioskDevice.create({
      data: { name: 'Requests test', keyHash: sha256(deviceKey) },
    });
    kiosk = await kioskHeaders(device.id, deviceKey, studentId);
    lonelyId = (await createStudent('Chưa có phụ huynh')).id;
    lonelyKiosk = await kioskHeaders(device.id, deviceKey, lonelyId);
  });

  afterAll(() => prisma.$disconnect());

  it('refuses a student with no linked parent (US-KIO-03-AC6)', async () => {
    const res = await ask(lonelyKiosk, { amountCredits: 50 });
    expect([res.status, code(res)]).toEqual([422, 'NO_PARENT_LINKED']);
  });

  it('rejects a note over 100 characters (US-KIO-03-AC2)', async () => {
    const res = await ask(kiosk, { amountCredits: 50, note: 'x'.repeat(101) });
    expect(res.status).toBe(400);
  });

  it('rejects an amount other than 20, 50, 100 or 200 credits (US-KIO-03-AC7)', async () => {
    for (const amountCredits of [0, 1, 30, 201, 2000]) {
      const res = await ask(kiosk, { amountCredits });
      expect([res.status, code(res)]).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect(await prisma.creditRequest.count({ where: { studentId } })).toBe(0);
  });

  it('sends a request, notifies both parents, and one parent approves into a paid top-up (US-KIO-03-AC1, US-KIO-03-AC3, US-PAR-05-AC2, US-PAR-05-AC3, US-PAR-05-AC6, US-PAR-05-AC7, US-PAR-10-AC1)', async () => {
    const created = await ask(kiosk, { amountCredits: 50, note: '  đi dã ngoại  ' }).expect(201);
    expect(created.body).toMatchObject({
      studentId,
      studentName: 'Học sinh xin xu',
      amountCredits: 50,
      note: 'đi dã ngoại',
      status: 'PENDING',
      topUpId: null,
    });
    const id: string = created.body.id;

    const notes = await prisma.notification.findMany({ where: { type: 'NEW_REQUEST' } });
    expect(notes.filter((n) => (n.data as { requestId?: string })?.requestId === id)).toHaveLength(
      2,
    );
    // Dad turned NEW_REQUEST emails off (FR-NOT-04).
    expect(send).toHaveBeenCalledTimes(1);

    const list = await request(app)
      .get('/api/v1/parent/requests?status=PENDING')
      .set(mom.auth)
      .expect(200);
    expect(list.body.map((r: { id: string }) => r.id)).toContain(id);
    const none = await request(app).get('/api/v1/parent/requests').set(stranger).expect(200);
    expect(none.body).toEqual([]);

    const notMine = await request(app)
      .post(`/api/v1/parent/requests/${id}/approve`)
      .set(stranger)
      .send({});
    expect(notMine.status).toBe(403);

    const checkout = await request(app)
      .post(`/api/v1/parent/requests/${id}/approve`)
      .set(dad.auth)
      .send({ amountCredits: 40 })
      .expect(201);
    expect(checkout.body).toMatchObject({
      studentId,
      amountCredits: 40,
      creditRequestId: id,
      status: 'PENDING',
    });

    // FR-REQ-03: closed for the other parent.
    const late = await request(app)
      .post(`/api/v1/parent/requests/${id}/decline`)
      .set(mom.auth)
      .send({});
    expect([late.status, code(late)]).toEqual([422, 'REQUEST_CLOSED']);

    await request(app)
      .post('/api/v1/dev/simulate-transfer')
      .set(dad.auth)
      .send({ amountVnd: checkout.body.amountVnd, content: checkout.body.paymentCode })
      .expect(200);
    const paid = await prisma.creditRequest.findUniqueOrThrow({ where: { id } });
    expect(paid).toMatchObject({ status: 'PAID', decidedById: dad.id });
  });

  it('declines with a reason (US-PAR-05-AC5)', async () => {
    const created = await ask(kiosk, { amountCredits: 20 }).expect(201);
    const res = await request(app)
      .post(`/api/v1/parent/requests/${created.body.id}/decline`)
      .set(mom.auth)
      .send({ reason: ' Đã đủ xu ' })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'DECLINED',
      declineReason: 'Đã đủ xu',
      decidedById: mom.id,
      decidedByName: 'Mẹ',
    });
  });

  it('keeps the request open when the top-up cannot start, then expires it after 7 days (US-PAR-05-AC4, US-PAR-05-AC6, US-SYS-02-AC2)', async () => {
    const created = await ask(kiosk, { amountCredits: 100 }).expect(201);
    const id: string = created.body.id;

    const tooBig = await request(app)
      .post(`/api/v1/parent/requests/${id}/approve`)
      .set(mom.auth)
      .send({ amountCredits: 1_000_000 });
    expect([tooBig.status, code(tooBig)]).toEqual([422, 'TOPUP_AMOUNT_OUT_OF_RANGE']);
    expect(await prisma.creditRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'PENDING',
      decidedById: null,
    });

    await prisma.creditRequest.update({ where: { id }, data: { expiresAt: new Date() } });
    await jobsService.expireRequests();
    expect((await prisma.creditRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
      'EXPIRED',
    );
    const closed = await request(app)
      .post(`/api/v1/parent/requests/${id}/approve`)
      .set(mom.auth)
      .send({});
    expect(code(closed)).toBe('REQUEST_CLOSED');
  });

  it('allows at most 3 requests a day (BR-09) (US-KIO-03-AC4)', async () => {
    const res = await ask(kiosk, { amountCredits: 20 });
    expect([res.status, code(res), res.body.error?.details]).toEqual([
      422,
      'REQUEST_LIMIT_REACHED',
      { maxPerDay: 3 },
    ]);

    const tomorrow = new Date(Date.now() + 86_400_000);
    await expect(
      requestsService.create(studentId, { amountCredits: 20 }, tomorrow),
    ).resolves.toMatchObject({ status: 'PENDING' });
  });

  // Uses the other student: the first one has no requests left today.
  it('accepts a request for 200 credits, the largest amount offered (US-KIO-03-AC1)', async () => {
    await prisma.parentStudent.create({ data: { parentId: mom.id, studentId: lonelyId } });

    const created = await ask(lonelyKiosk, { amountCredits: 200 }).expect(201);
    expect(
      await prisma.creditRequest.findUniqueOrThrow({ where: { id: created.body.id } }),
    ).toMatchObject({ studentId: lonelyId, amountCredits: 200, status: 'PENDING' });
  });
});
