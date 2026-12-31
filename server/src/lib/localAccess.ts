import { createHash, timingSafeEqual } from 'crypto';
import cors from 'cors';
import type { RequestHandler } from 'express';

/** Sent by the Tempo window with every API request; see electron-app/src/main/localServer.ts. */
export const CLIENT_SECRET_HEADER = 'x-tempo-client-secret';

/** The packaged window loads from file://; development uses a loopback dev server. */
export function isTempoOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === 'null' || origin === 'file://') return true;
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
}

/** Refuse browser requests made by websites, including their preflights. */
export const rejectForeignOrigins: RequestHandler = (req, res, next) => {
  if (isTempoOrigin(req.headers.origin)) next();
  else res.sendStatus(403);
};

export const tempoCors = cors({
  origin: (origin, callback) => callback(null, isTempoOrigin(origin)),
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', CLIENT_SECRET_HEADER],
});

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * An origin alone proves nothing: sandboxed frames on any website also send
 * `null`. Only the Tempo window knows the secret created for this launch.
 * Without a configured secret, every request is refused.
 */
export function requireClientSecret(expected: string | undefined): RequestHandler {
  return (req, res, next) => {
    const supplied = req.header(CLIENT_SECRET_HEADER);
    if (expected && supplied && timingSafeEqual(digest(supplied), digest(expected))) next();
    else res.sendStatus(403);
  };
}
