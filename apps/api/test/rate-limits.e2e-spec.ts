import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/prisma';

// The numbers are written out, not read from RULES: they are what NFR-SEC-07 promises.
// The kiosk's 5 refused PINs a minute are in kiosk.e2e-spec.ts.
describe('Rate limits of the real routes (NFR-SEC-07)', () => {
  const app = createApp();
  app.set('trust proxy', 'loopback'); // X-Forwarded-For gives each test its own budget

  afterAll(() => prisma.$disconnect());

  const signIn = (ip: string) =>
    request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      // A new account each time, so the lock after 5 wrong passwords (BR-11) cannot answer first.
      .send({ identifier: `nobody-${randomUUID()}`, password: 'wrong password' });
  const webhook = (ip: string) =>
    request(app).post('/api/v1/webhooks/sepay').set('X-Forwarded-For', ip).send({});

  it.each([
    { name: 'sign-ins', limit: 10, call: signIn },
    { name: 'webhooks', limit: 60, call: webhook },
  ])(
    'answers $limit $name a minute from one address, then 429 (NFR-SEC-07-AC2)',
    async ({ limit, call }) => {
      for (let n = 1; n <= limit; n++) {
        expect([n, (await call('192.0.2.50')).status]).toEqual([n, 401]);
      }
      const blocked = await call('192.0.2.50');
      expect([blocked.status, blocked.body.error?.code]).toEqual([429, 'RATE_LIMITED']);
      expect((await call('192.0.2.51')).status).toBe(401);
    },
  );
});
