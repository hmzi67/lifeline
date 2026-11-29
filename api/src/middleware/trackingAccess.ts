import { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { findActiveLicense, findFreeWeek } from '../services/subscriptionAccessService.js';
import { verifyAccessToken } from '../utils/accessToken.js';

/**
 * Once the free week ends without VIP, the user's own tracking data is read-only. Same list as
 * the app's services/accessGate.ts; the app shows the "buy VIP" popup, this makes it binding
 * (and keeps the paid AI food scan from being used without access).
 */
export const TRACKING_PREFIXES = [
  '/active-diet-plans', '/active-exercise-plans', '/challenges', '/cheat-days', '/diet-meal-logs',
  '/fasting-logs', '/favorite-diet-plans', '/favorite-exercise-plans', '/favorite-meditations',
  '/favorite-sleep', '/food-logs', '/food-scan', '/medication-reminders', '/medications',
  '/meditation-logs', '/meditation-sessions', '/progress', '/sleep-logs', '/user-daily-routines',
  '/user-diet-plans', '/user-exercise-progress', '/user-exercises', '/warmup', '/water-goals',
  '/water-intake', '/weight-logs',
];

// Buying a challenge entry is a payment, and reporting a challenge is a safety action.
const ALWAYS_ALLOWED = /^\/challenges\/([^/]+\/(checkout(\/confirm)?|report)|apple-purchases)\/?$/;

/** `path` is relative to /api. */
export const isTrackingWrite = (method: string, path: string) =>
  !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())
  && !ALWAYS_ALLOWED.test(path)
  && TRACKING_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

/** Mounted on /api before the routers. Who the caller is stays the routers' job (authenticate). */
const trackingAccess = async (req: Request, res: Response, next: NextFunction) => {
  if (!isTrackingWrite(req.method, req.path)) return next();
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next();

  let userId: string;
  try {
    userId = verifyAccessToken(header.substring(7)).userId;
  } catch {
    return next(); // authenticate answers with the right 401
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, role: { select: { name: true } } },
    });
    // Unknown users get authenticate's 401; staff manage content without a subscription.
    if (!user || user.role?.name === 'admin') return next();
    if (await findActiveLicense(userId) || (await findFreeWeek(user.email)).active) return next();
    return res.status(403).json({
      success: false,
      message: 'An active Lifeline VIP subscription is required',
      code: 'ACTIVE_SUBSCRIPTION_REQUIRED',
    });
  } catch (error) {
    return next(error);
  }
};

export default trackingAccess;
