import { Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { hashSecret } from '../src/common/utils/hash';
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

  it('returns summaries only for the signed-in parent’s linked children', async () => {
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

  it('returns an empty list for a parent with no links', async () => {
    await request(app).get(path).set('Authorization', `Bearer ${unlinkedToken}`).expect(200, []);
  });

  it('rejects a signed-in user with a different role', async () => {
    await request(app).get(path).set('Authorization', `Bearer ${adminToken}`).expect(403);
  });

  it('returns child details with net daily spending and the other parent for either viewer', async () => {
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

  it('rejects detail requests without a token, parent role, or link to that child', async () => {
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
});
