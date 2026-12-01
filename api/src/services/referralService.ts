import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Referral codes (admin "Referral Codes", given to doctors):
 * - entered at email sign-up; the user is linked to the code and the code's use count goes up;
 * - the user's first successful card payment gets the code's discount, once;
 * - a coupon is never stacked on top: the bigger of the two discounts is used (a tie uses the
 *   referral, so the coupon stays available for a later payment).
 * App Store purchases cannot take our discounts; the referral is still recorded for the admin.
 */

export class ReferralError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
    this.name = 'ReferralError';
  }
}

type Db = PrismaClient | Prisma.TransactionClient;

/** Payment states that mean the user already paid (or started a card trial) once. */
const PAID_STATUSES = ['COMPLETED', 'TRIALING', 'REFUNDED'];

/** A sign-up form sends '' when the field is left empty; that means no code. */
export const normalizeReferralCode = (code: unknown): string | undefined => {
  if (typeof code !== 'string') return undefined;
  const trimmed = code.trim().toUpperCase();
  return trimmed ? trimmed : undefined;
};

/** The code a new sign-up may use; throws ReferralError with a message for the user otherwise. */
export const findSignupReferral = async (db: Db, code: string) => {
  const referral = await db.referralCode.findUnique({ where: { code: code.trim().toUpperCase() } });
  if (!referral) throw new ReferralError('This referral code is not valid. Check it or leave the field empty.');
  if (!referral.isActive) throw new ReferralError('This referral code is no longer active.');
  if (referral.expiresAt && new Date() > referral.expiresAt) throw new ReferralError('This referral code has expired.');
  if (referral.currentUses >= referral.maxUses) throw new ReferralError('This referral code has reached its limit.');
  return referral;
};

/**
 * Links `userId` to the referral code and counts the use. A user keeps the first code they
 * signed up with. Returns false when nothing was recorded (already linked, or the code filled
 * up between the check and now).
 */
export const recordSignupReferral = async (db: PrismaClient, userId: string, referralCodeId: string) =>
  db.$transaction(async tx => {
    // The code row is locked first, so two sign-ups at once cannot pass its limit.
    await tx.$queryRaw`SELECT id FROM referral_codes WHERE id = ${referralCodeId} FOR UPDATE`;
    const current = await tx.referralCode.findUnique({
      where: { id: referralCodeId },
      select: { currentUses: true, maxUses: true },
    });
    if (!current || current.currentUses >= current.maxUses) return false;

    const linked = await tx.user.updateMany({
      where: { id: userId, referredByCodeId: null },
      data: { referredByCodeId: referralCodeId },
    });
    if (linked.count !== 1) return false;

    await tx.referralCode.update({ where: { id: referralCodeId }, data: { currentUses: { increment: 1 } } });

    await tx.referralUsage.upsert({
      where: { referralCodeId_userId: { referralCodeId, userId } },
      create: { referralCodeId, userId },
      update: {},
    });
    return true;
  });

export type PendingReferral = { code: string; discountPercent: number };

/**
 * The referral discount `userId` still has: they signed up with a code that is still active,
 * the discount was never applied, and they have not paid before.
 */
export const findPendingReferral = async (db: Db, userId: string): Promise<PendingReferral | null> => {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { referredByCode: { select: { id: true, code: true, discountPercent: true, isActive: true } } },
  });
  const referral = user?.referredByCode;
  if (!referral?.isActive || referral.discountPercent <= 0) return null;

  const usage = await db.referralUsage.findUnique({
    where: { referralCodeId_userId: { referralCodeId: referral.id, userId } },
    select: { paymentId: true },
  });
  if (usage?.paymentId) return null;

  const paidBefore = await db.subscriptionPayment.findFirst({
    where: { userId, status: { in: PAID_STATUSES } },
    select: { id: true },
  });
  if (paidBefore) return null;

  return { code: referral.code, discountPercent: referral.discountPercent };
};

export type ChosenDiscount =
  | { source: 'coupon'; code: string; discountPercent: number }
  | { source: 'referral'; code: string; discountPercent: number }
  | null;

/** Never both: the bigger discount wins; on a tie the referral is used and the coupon kept. */
export const chooseDiscount = (
  coupon: { code: string; discountPercent: number } | null,
  referral: PendingReferral | null,
): ChosenDiscount => {
  if (referral && (!coupon || referral.discountPercent >= coupon.discountPercent)) {
    return { source: 'referral', code: referral.code, discountPercent: referral.discountPercent };
  }
  if (coupon) return { source: 'coupon', code: coupon.code, discountPercent: coupon.discountPercent };
  return null;
};

/**
 * Marks the user's referral discount as spent on `paymentId`. Call inside the transaction that
 * finalizes the payment; safe to call twice (only an unspent usage is updated).
 */
export const recordReferralDiscount = async (db: Db, code: string, userId: string, paymentId: string) => {
  const referral = await db.referralCode.findUnique({ where: { code: code.trim().toUpperCase() }, select: { id: true } });
  if (!referral) return false;
  const marked = await db.referralUsage.updateMany({
    where: { referralCodeId: referral.id, userId, paymentId: null },
    data: { paymentId },
  });
  return marked.count === 1;
};
