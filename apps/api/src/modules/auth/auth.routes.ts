import { API_PREFIX, PERMISSIONS, RULES } from '@schoolcoin/types';
import { Router, type Response } from 'express';
import { currentUser } from '../../common/http/request';
import { route } from '../../common/http/route';
import { notImplemented } from '../../common/utils/todo';
import { config } from '../../config';
import { authService } from './auth.service';
import { loginSchema } from './dto/login.dto';

/** BE-1 — FR-AUTH-01…06 */
export const authRouter = Router();
const tag = 'auth';
const LOGIN_LIMIT = RULES.RATE_LIMIT_LOGIN;

function sendLoginResult(
  res: Response,
  { result, refreshToken, refreshExpiresAt }: Awaited<ReturnType<typeof authService.login>>,
) {
  res.cookie('refresh_token', refreshToken, {
    httpOnly: true,
    secure: config.env === 'production',
    sameSite: 'lax',
    path: `/${API_PREFIX}/auth`,
    expires: refreshExpiresAt,
  });
  return result;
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
  handler: async (req, res) => sendLoginResult(res, await authService.login(req.body)),
});

route(authRouter, {
  method: 'post',
  path: '/auth/refresh',
  name: 'refresh',
  tag,
  public: true,
  status: 200,
  handler: () => notImplemented('FR-AUTH-05'),
});

route(authRouter, {
  method: 'post',
  path: '/auth/logout',
  name: 'logout',
  tag,
  status: 204,
  handler: () => notImplemented('FR-AUTH-01'),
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
  status: 204,
  handler: () => notImplemented('FR-AUTH-03'),
});

route(authRouter, {
  method: 'post',
  path: '/auth/reset-password',
  name: 'resetPassword',
  tag,
  public: true,
  status: 204,
  handler: () => notImplemented('FR-AUTH-03'),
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
