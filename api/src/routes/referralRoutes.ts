import { Router } from 'express';
import {
  createReferralCode,
  getAllReferralCodes,
  getReferralCodeById,
  updateReferralCode,
  deleteReferralCode,
  validateReferralCode,
  getReferralCodeStats,
  getMyReferralDiscount,
  applyReferralCode,
} from '../controllers/referralController.js';
import authenticate from '../middleware/authenticate.js';
import authorize from '../middleware/authorize.js';

const router = Router();

// ─── User Routes (authenticated) ─────────────────────────────────────────────

// POST /api/referral-codes/validate  - validate a referral code before payment
router.post('/validate', authenticate, validateReferralCode);

// GET  /api/referral-codes/mine      - the referral discount the user's first card payment gets
// (declared before /:id, which is admin only)
router.get('/mine', authenticate, getMyReferralDiscount);

// POST /api/referral-codes/apply     - add a referral code before the user's first card payment
router.post('/apply', authenticate, applyReferralCode);

// ─── Admin Routes (admin only) ────────────────────────────────────────────────

// GET  /api/referral-codes           - list all referral codes
router.get('/', authenticate, authorize(['admin']), getAllReferralCodes);

// POST /api/referral-codes           - create a new referral code
router.post('/', authenticate, authorize(['admin']), createReferralCode);

// GET  /api/referral-codes/:id       - get referral code by id
router.get('/:id', authenticate, authorize(['admin']), getReferralCodeById);

// GET  /api/referral-codes/:id/stats - get usage stats for a referral code
router.get('/:id/stats', authenticate, authorize(['admin']), getReferralCodeStats);

// PUT  /api/referral-codes/:id       - update a referral code
router.put('/:id', authenticate, authorize(['admin']), updateReferralCode);

// DELETE /api/referral-codes/:id     - delete a referral code
router.delete('/:id', authenticate, authorize(['admin']), deleteReferralCode);

export default router;
