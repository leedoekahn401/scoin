import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DEMO_PASSWORD } from '../prisma/seed/users.seed';
import { createApp } from '../src/app';
import { prisma } from '../src/prisma';

describe('Printing cards (FR-ADM-02)', () => {
  const app = createApp();

  afterAll(() => prisma.$disconnect());

  it('prints only the active card, never a locked or replaced one (US-ADM-02-AC5)', async () => {
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin@schoolcoin.local', password: DEMO_PASSWORD })
      .expect(200);
    const issuedById = login.body.user.id;
    const student = (fullName: string, cards: ('ACTIVE' | 'LOCKED' | 'REPLACED')[]) =>
      prisma.student.create({
        data: {
          studentCode: `C${randomUUID()}`,
          fullName,
          className: '7A',
          photoUrl: '/uploads/photo.jpg',
          wallet: { create: {} },
          cards: { create: cards.map((status) => ({ code: randomUUID(), status, issuedById })) },
        },
        include: { cards: true },
      });
    const reissued = await student('Đổi thẻ', ['REPLACED', 'ACTIVE']);
    const locked = await student('Khóa thẻ', ['REPLACED', 'LOCKED']);
    const none = await student('Chưa có thẻ', []);

    const res = await request(app)
      .get('/api/v1/admin/cards/print')
      .query({ studentIds: [locked.id, none.id, reissued.id].join(',') })
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200);

    expect(res.body).toEqual([
      {
        studentId: reissued.id,
        fullName: 'Đổi thẻ',
        className: '7A',
        studentCode: reissued.studentCode,
        photoUrl: '/uploads/photo.jpg',
        cardCode: reissued.cards.find((card) => card.status === 'ACTIVE')!.code,
      },
    ]);
  });
});
