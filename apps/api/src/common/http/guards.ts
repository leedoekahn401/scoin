import { RULES } from '@schoolcoin/types';
import type { RequestHandler } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { config } from '../../config';
import { prisma } from '../../prisma';
import { AppError } from '../errors/app-error';
import { sha256 } from '../utils/codes';
import type { RouteSpec } from './route';

/** FR-KIO-06: checks X-Kiosk-Key against registered, active kiosk devices. */
export const kioskDevice: RequestHandler = async (req, _res, next) => {
  const key = req.header('x-kiosk-key');
  if (!key) throw new AppError('KIOSK_UNKNOWN', 401, 'Missing kiosk key');

  const device = await prisma.kioskDevice.findUnique({ where: { keyHash: sha256(key) } });
  if (!device?.active) throw new AppError('KIOSK_UNKNOWN', 401, 'Unknown kiosk');

  await prisma.kioskDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
  req.kioskDeviceId = device.id;
  next();
};

/**
 * FR-KIO-05: requires a live student session (X-Kiosk-Session) on the calling kiosk; none is left
 * after sign-out. Use after kioskDevice.
 */
export const kioskSession: RequestHandler = async (req, _res, next) => {
  const token = req.header('x-kiosk-session');
  if (!token) throw new AppError('KIOSK_SESSION_EXPIRED', 401, 'Missing kiosk session');

  // Conditional update: only a live session on this kiosk slides forward (B7: 2 minutes after last activity).
  const now = new Date();
  const tokenHash = sha256(token);
  const { count } = await prisma.kioskSession.updateMany({
    where: { tokenHash, deviceId: req.kioskDeviceId, endedAt: null, expiresAt: { gt: now } },
    data: { expiresAt: new Date(now.getTime() + RULES.KIOSK_SESSION_MINUTES * 60_000) },
  });
  if (count === 0) throw new AppError('KIOSK_SESSION_EXPIRED', 401, 'Kiosk session expired');

  const session = await prisma.kioskSession.findUniqueOrThrow({ where: { tokenHash } });
  req.kioskSessionId = session.id;
  req.kioskStudentId = session.studentId;
  next();
};

/** FR-TOP-03, NFR-SEC-03: SePay sends `Authorization: Apikey <SEPAY_WEBHOOK_KEY>`. */
export const sepayApiKey: RequestHandler = (req, _res, next) => {
  const expected = Buffer.from(`Apikey ${config.sepay.webhookKey}`);
  const actual = Buffer.from(req.header('authorization') ?? '');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new AppError('UNAUTHENTICATED', 401, 'Unauthorized');
  }
  next();
};

/** Kiosk routes acting for the signed-in student: device key + live session instead of a JWT. */
export const kioskStudentRoute: Pick<RouteSpec, 'public' | 'guards' | 'security'> = {
  public: true,
  guards: [kioskDevice, kioskSession],
  security: ['kiosk-device', 'kiosk-session'],
};
