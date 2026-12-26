import type { RequestHandler } from 'express';
import { isIP } from 'node:net';

/**
 * Behind a proxy every connection comes from the proxy, so req.ip (rate limits, audit log) is read
 * from the header in which the proxy reports the caller.
 * shortcut: anyone who reaches the API without passing the proxy can forge the header; block that
 * path, or have the proxy send a secret, before real money is involved.
 */
export function clientIp(header: string): RequestHandler {
  return (req, _res, next) => {
    const ip = req.get(header);
    if (ip && isIP(ip)) Object.defineProperty(req, 'ip', { value: ip });
    next();
  };
}
