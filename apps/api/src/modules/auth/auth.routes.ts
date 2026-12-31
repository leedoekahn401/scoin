import { API_PREFIX, PERMISSIONS, RULES } from '@schoolcoin/types';
import { Router, type CookieOptions, type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { forbidden } from '../../common/errors/http-errors';
import { currentUser } from '../../common/http/request';
import { route } from '../../common/http/route';
import { config } from '../../config';
import { authService } from './auth.service';
import { changePasswordSchema } from './dto/change-password.dto';
import { forgotPasswordSchema } from './dto/forgot-password.dto';
import { loginSchema } from './dto/login.dto';
import { resetPasswordSchema } from './dto/reset-password.dto';
import { updateMeSchema } from './dto/update-me.dto';

/** BE-3 — UC-02: sign-in, sessions, passwords and the own profile. */
export const authRouter = Router();
const tag = 'auth';
const LOGIN_LIMIT = RULES.RATE_LIMIT_LOGIN;
const REFRESH_COOKIE = 'refresh_token';
const refreshCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: config.env === 'production',
  sameSite: 'lax',
  path: `/${API_PREFIX}/auth`,
};

function refreshCookieName(req: Request): string {
  const origin = req.get('Origin');
  if (origin === undefined) return REFRESH_COOKIE;

  const host = req.get('Host');
  const sameHost = host && (origin === `http://${host}` || origin === `https://${host}`);
  if (!sameHost && !config.corsOrigins.includes(origin))
    throw forbidden('Auth origin is not allowed');

  // Each browser app keeps an independent refresh cookie, even on the same API host.
  const suffix = createHash('sha256').update(origin).digest('hex').slice(0, 24);
  return `${REFRESH_COOKIE}_${suffix}`;
}

function refreshCookie(req: Request, name: string): string | undefined {
  const token: unknown = req.cookies?.[name];
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

function withRefreshCookie<T>(
  res: Response,
  name: string,
  {
    result,
    refreshToken,
    refreshExpiresAt,
  }: { result: T; refreshToken: string; refreshExpiresAt: Date },
) {
  res.cookie(name, refreshToken, {
    ...refreshCookieOptions,
    expires: refreshExpiresAt,
  });
  return result;
}

async function login(req: Request, res: Response) {
  return withRefreshCookie(res, refreshCookieName(req), await authService.login(req.body));
}

async function refresh(req: Request, res: Response) {
  const name = refreshCookieName(req);
  return withRefreshCookie(res, name, await authService.refresh(refreshCookie(req, name)));
}

async function logout(req: Request, res: Response): Promise<void> {
  const name = refreshCookieName(req);
  await authService.logout(refreshCookie(req, name));
  res.clearCookie(name, refreshCookieOptions);
}

/**
 * FR-AUTH-01, FR-AUTH-05, FR-AUTH-06: email or username + password → access token; sets the refresh
 * cookie.
 */
route(authRouter, {
  method: 'post',
  path: '/auth/login',
  name: 'login',
  tag,
  public: true,
  throttle: LOGIN_LIMIT,
  body: loginSchema,
  status: 200,
  handler: login,
});

/** FR-AUTH-05 */
route(authRouter, {
  method: 'post',
  path: '/auth/refresh',
  name: 'refresh',
  tag,
  public: true,
  security: ['cookie'],
  status: 200,
  handler: refresh,
});

/** FR-AUTH-05 */
route(authRouter, {
  method: 'post',
  path: '/auth/logout',
  name: 'logout',
  tag,
  public: true,
  security: ['cookie'],
  status: 204,
  handler: logout,
});

/** FR-AUTH-02 */
route(authRouter, {
  method: 'post',
  path: '/auth/change-password',
  name: 'changePassword',
  tag,
  roles: PERMISSIONS.SELF_PROFILE,
  body: changePasswordSchema,
  status: 204,
  handler: (req) => authService.changePassword(currentUser(req).id, req.body),
});

/** FR-AUTH-03 */
route(authRouter, {
  method: 'post',
  path: '/auth/forgot-password',
  name: 'forgotPassword',
  tag,
  public: true,
  throttle: LOGIN_LIMIT,
  body: forgotPasswordSchema,
  status: 204,
  handler: (req) => authService.forgotPassword(req.body),
});

/** FR-AUTH-02, FR-AUTH-03, FR-FAM-01: takes a 12-hour setup token or a 30-minute recovery token. */
route(authRouter, {
  method: 'post',
  path: '/auth/reset-password',
  name: 'resetPassword',
  tag,
  public: true,
  throttle: LOGIN_LIMIT,
  body: resetPasswordSchema,
  status: 204,
  handler: (req) => authService.resetPassword(req.body),
});

/** FR-AUTH-01: profile and role of the signed-in user. */
route(authRouter, {
  method: 'get',
  path: '/me',
  name: 'me',
  tag,
  roles: PERMISSIONS.SELF_PROFILE,
  handler: (req) => authService.me(currentUser(req).id),
});

/** FR-AUTH-02, FR-NOT-04: name, phone and email preferences. */
route(authRouter, {
  method: 'patch',
  path: '/me',
  name: 'updateMe',
  tag,
  roles: PERMISSIONS.SELF_PROFILE,
  body: updateMeSchema,
  handler: (req) => authService.updateMe(currentUser(req).id, req.body),
});
