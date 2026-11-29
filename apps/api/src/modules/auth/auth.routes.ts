import { API_PREFIX, PERMISSIONS, RULES } from '@schoolcoin/types';
import { Router, type CookieOptions, type Request, type Response } from 'express';
import { currentUser } from '../../common/http/request';
import { route } from '../../common/http/route';
import { notImplemented } from '../../common/utils/todo';
import { config } from '../../config';
import { authService } from './auth.service';
import { changePasswordSchema } from './dto/change-password.dto';
import { forgotPasswordSchema } from './dto/forgot-password.dto';
import { loginSchema } from './dto/login.dto';
import { resetPasswordSchema } from './dto/reset-password.dto';
import { updateMeSchema } from './dto/update-me.dto';

/** BE-1 — FR-AUTH-01…06 */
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

function refreshCookie(req: Request): string | undefined {
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

function withRefreshCookie<T>(
  res: Response,
  {
    result,
    refreshToken,
    refreshExpiresAt,
  }: { result: T; refreshToken: string; refreshExpiresAt: Date },
) {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...refreshCookieOptions,
    expires: refreshExpiresAt,
  });
  return result;
}

async function logout(req: Request, res: Response): Promise<void> {
  await authService.logout(refreshCookie(req));
  res.clearCookie(REFRESH_COOKIE, refreshCookieOptions);
}

/** Email or username + password → access token; sets the refresh cookie. */
route(authRouter, {
  method: 'post',
  path: '/auth/login',
  name: 'login',
  tag,
  public: true,
  throttle: LOGIN_LIMIT,
  body: loginSchema,
  status: 200,
  handler: async (req, res) => withRefreshCookie(res, await authService.login(req.body)),
});

route(authRouter, {
  method: 'post',
  path: '/auth/refresh',
  name: 'refresh',
  tag,
  public: true,
  security: ['cookie'],
  status: 200,
  handler: async (req, res) =>
    withRefreshCookie(res, await authService.refresh(refreshCookie(req))),
});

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

/** name, email, phone, password, inviteCode */
route(authRouter, {
  method: 'post',
  path: '/auth/register-parent',
  name: 'registerParent',
  tag,
  public: true,
  throttle: LOGIN_LIMIT,
  handler: () => notImplemented('FR-AUTH-02'),
});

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

/** Profile and role of the signed-in user. */
route(authRouter, {
  method: 'get',
  path: '/me',
  name: 'me',
  tag,
  roles: PERMISSIONS.SELF_PROFILE,
  handler: (req) => authService.me(currentUser(req).id),
});

route(authRouter, {
  method: 'patch',
  path: '/me',
  name: 'updateMe',
  tag,
  roles: PERMISSIONS.SELF_PROFILE,
  body: updateMeSchema,
  handler: (req) => authService.updateMe(currentUser(req).id, req.body),
});
