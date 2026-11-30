import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { scanFood } from '../controllers/foodScanController.js';
import authenticate from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validateRequest.js';
import { foodScanBody } from '../validators/trackingSchemas.js';

const router = Router();

const DAY_MS = 24 * 60 * 60 * 1000;

const foodScanRateLimiter = rateLimit({
  windowMs: Number(process.env.FOOD_SCAN_RATE_LIMIT_WINDOW_MS || 60_000),
  limit: Number(process.env.FOOD_SCAN_RATE_LIMIT_MAX || 10),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as any).user?.id || 'anonymous',
  // A scan that failed (no photo, AI down, timeout) doesn't count against the user.
  skipFailedRequests: true,
  handler: (_req, res) => {
    res.status(429).json({
      error_code: 'rate_limit',
      message: 'Too many requests. Try again in a moment.',
    });
  },
});

// Each scan is a paid AI call: one person gets this many a day (counted from their first scan).
// Kept in this process's memory, like the limiter above; the API runs as one process.
const foodScanDailyLimiter = rateLimit({
  windowMs: DAY_MS,
  limit: Number(process.env.FOOD_SCAN_DAILY_MAX || 60),
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => `daily:${(req as any).user?.id || 'anonymous'}`,
  skipFailedRequests: true,
  handler: (_req, res) => {
    res.status(429).json({
      error_code: 'rate_limit',
      message: "You've used all of today's food scans. You can scan again tomorrow.",
    });
  },
});

router.post('/', authenticate, foodScanRateLimiter, foodScanDailyLimiter, validateBody(foodScanBody), scanFood);

export default router;
