import express from 'express';
import request from 'supertest';
import { clientIp } from './client-ip';
import { errorHandler } from './error-handler';
import { rateLimit } from './rate-limit';

describe('clientIp', () => {
  const app = express()
    .use(clientIp('X-Vercel-Forwarded-For'))
    .get('/ip', (req, res) => void res.json(req.ip))
    .get('/limited', rateLimit(1), (_req, res) => void res.json('ok'))
    .use(errorHandler);
  const get = (path: string, ip?: string) => {
    const call = request(app).get(path);
    return ip === undefined ? call : call.set('X-Vercel-Forwarded-For', ip);
  };

  it('is the address the proxy reports, not the proxy itself (US-ADM-08-AC1)', async () => {
    expect((await get('/ip', '203.0.113.7')).body).toBe('203.0.113.7');
    expect((await get('/ip', '2001:db8::7')).body).toBe('2001:db8::7');
  });

  it('gives each caller behind the proxy their own rate limit (NFR-SEC-07-AC1)', async () => {
    await get('/limited', '203.0.113.1').expect(200);
    await get('/limited', '203.0.113.1').expect(429);
    await get('/limited', '203.0.113.2').expect(200);
  });

  it('keeps the connection address when the header is missing or not an IP', async () => {
    const connection = (await get('/ip')).body;
    expect(connection).toMatch(/127\.0\.0\.1$|^::1$/);
    for (const bad of ['', 'abc', '203.0.113.7, 10.0.0.1']) {
      expect((await get('/ip', bad)).body).toBe(connection);
    }
  });
});
