import type Stripe from 'stripe';
import { prisma } from '../config/database.js';
import { notifyUser } from './notificationService.js';
import { PLANS_SCREEN } from '../utils/notificationScreens.js';

const subtractMonths = (date: Date, months: number): Date => {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() - months);
  return result;
};

/**
 * A plan (VIP) payment refunded in Stripe: the plan ends now, like an Apple refund does.
 * Before this, a refunded user kept full access until the plan's end date.
 *
 * A plan bought early starts when the running one ends (see finalizePaidAccess), so plans
 * bought after the refunded one are moved back by the refunded plan's unused time. Otherwise
 * the refunded month would still sit in the middle of the user's access.
 *
 * A partial refund (a goodwill credit, say) keeps the plan. Returns whether the charge was a plan payment.
 */
export const handlePlanChargeRefunded = async (charge: Stripe.Charge, now = new Date()): Promise<boolean> => {
  const intentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (!intentId) return false;
  const payment = await prisma.subscriptionPayment.findFirst({
    where: { stripePaymentIntentId: intentId },
    select: { id: true, userId: true, planName: true },
  });
  if (!payment?.userId) return false;
  if (!(charge.refunded || charge.amount_refunded >= charge.amount)) return true;
  const userId = payment.userId;

  const ended = await prisma.$transaction(async tx => {
    const current = await tx.subscriptionPayment.findUnique({
      where: { id: payment.id },
      select: { status: true, durationMonths: true, currentPeriodEnd: true },
    });
    if (!current || current.status === 'REFUNDED') return false;

    const licenses = await tx.userLicense.findMany({ where: { paymentId: payment.id, userId } });
    let unusedMs = 0;
    let latestEnd: Date | null = null;
    let earliestCreated: Date | null = null;
    for (const license of licenses) {
      if (license.createdAt && (!earliestCreated || license.createdAt < earliestCreated)) earliestCreated = license.createdAt;
      if (!license.expiresAt || license.expiresAt <= now) continue;
      const start = subtractMonths(license.expiresAt, current.durationMonths || 1);
      unusedMs = Math.max(unusedMs, license.expiresAt.getTime() - Math.max(now.getTime(), start.getTime()));
      if (!latestEnd || license.expiresAt > latestEnd) latestEnd = license.expiresAt;
    }

    await tx.userLicense.updateMany({
      where: { paymentId: payment.id, userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      data: { expiresAt: now },
    });
    await tx.subscriptionPayment.update({
      where: { id: payment.id },
      data: {
        status: 'REFUNDED',
        cancelAtPeriodEnd: false,
        currentPeriodEnd: current.currentPeriodEnd && current.currentPeriodEnd < now ? current.currentPeriodEnd : now,
      },
    });

    // Plans stacked after this one (bought early, Stripe only: Apple keeps its own dates).
    if (unusedMs > 0 && latestEnd) {
      const later = await tx.userLicense.findMany({
        where: {
          userId,
          paymentId: { not: payment.id },
          appStoreEntitlementKey: null,
          expiresAt: { gt: latestEnd },
          ...(earliestCreated ? { createdAt: { gt: earliestCreated } } : {}),
        },
      });
      for (const license of later) {
        const moved = new Date(Math.max(now.getTime(), license.expiresAt!.getTime() - unusedMs));
        await tx.userLicense.update({ where: { id: license.id }, data: { expiresAt: moved } });
        if (license.paymentId) {
          await tx.subscriptionPayment.updateMany({
            where: { id: license.paymentId, currentPeriodEnd: { gt: moved } },
            data: { currentPeriodEnd: moved },
          });
        }
      }
    }
    return true;
  });

  if (ended) {
    await notifyUser(userId, {
      type: 'payment',
      title: 'Plan payment refunded',
      body: `Your payment for ${payment.planName ? `the ${payment.planName} plan` : 'your Lifeline plan'} was refunded, so that plan has ended.`,
      data: { screen: PLANS_SCREEN },
    });
  }
  return true;
};
