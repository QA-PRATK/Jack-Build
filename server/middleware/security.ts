import crypto from 'crypto';
import { RequestHandler } from 'express';
import { AppError } from './error';

/**
 * Only the app itself knows this key (Electron generates it at start-up and hands it to the window), so a web page
 * open in a browser, or another program on this computer, cannot talk to the local API even though it is reachable.
 */
export const requireAppKey = (key: string): RequestHandler => {
  const want = Buffer.from(key);
  return (req, _res, next) => {
    if (req.method === 'OPTIONS') return next();                     // the browser's permission check carries no custom headers
    const got = Buffer.from(String(req.headers['x-app-key'] ?? ''));
    if (got.length === want.length && crypto.timingSafeEqual(got, want)) return next();
    next(new AppError(403, 'This request did not come from the Shop Billing app.'));
  };
};

/** A simple per-computer limit on how fast sign-in style requests may arrive. */
export function rateLimiter(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip ?? 'local';
    let h = hits.get(key);
    if (!h || h.reset <= now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    h.n += 1;
    if (hits.size > 1000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
    if (h.n > max) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return next(new AppError(429, 'Too many attempts. Please wait a minute and try again.'));
    }
    next();
  };
}
