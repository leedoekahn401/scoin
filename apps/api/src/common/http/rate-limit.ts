import type { Request, RequestHandler } from 'express';
import { AppError } from '../errors/app-error';

const WINDOW_MS = 60_000;

interface RateLimitOptions {
  now?: () => number;
  /** Whose budget a call uses; the client IP by default. */
  key?: (req: Request) => string | undefined;
  /** Give the call back when it is answered below 400, so only refused calls use up the budget. */
  failuresOnly?: boolean;
}

/**
 * Fixed one-minute window per client IP and route (NFR-SEC-07), like @nestjs/throttler's default.
 * shortcut: in-memory, so limits are per process; move to Redis when the API runs on more than one instance.
 */
export function rateLimit(
  limit: number,
  { now = Date.now, key = (req) => req.ip, failuresOnly = false }: RateLimitOptions = {},
): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req, res, next) => {
    const t = now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);

    const caller = key(req) ?? 'unknown';
    const current = hits.get(caller);
    const entry = current && current.resetAt > t ? current : { count: 0, resetAt: t + WINDOW_MS };
    hits.set(caller, entry);
    if (++entry.count > limit) throw new AppError('RATE_LIMITED', 429, 'Too Many Requests');
    // Counted first and given back later, so calls sent at the same moment cannot pass the limit.
    if (failuresOnly) {
      res.on('finish', () => {
        if (res.statusCode < 400) entry.count--;
      });
    }
    next();
  };
}
