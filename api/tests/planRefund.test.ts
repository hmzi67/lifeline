export {};

// A tiny in-memory store for the two tables the refund touches.
type License = { id: string; userId: string; paymentId: string | null; appStoreEntitlementKey: string | null; createdAt: Date | null; expiresAt: Date | null };
type Payment = { id: string; userId: string | null; planName: string | null; status: string; durationMonths: number | null; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean; stripePaymentIntentId: string | null };

let payments: Payment[] = [];
let licenses: License[] = [];

const gt = (value: Date | null, bound: Date) => !!value && value > bound;
const matchesLicense = (l: License, where: any): boolean => {
  if (where.userId && l.userId !== where.userId) return false;
  if (typeof where.paymentId === 'string' && l.paymentId !== where.paymentId) return false;
  if (where.paymentId?.not && l.paymentId === where.paymentId.not) return false;
  if ('appStoreEntitlementKey' in where && l.appStoreEntitlementKey !== where.appStoreEntitlementKey) return false;
  if (where.expiresAt?.gt && !gt(l.expiresAt, where.expiresAt.gt)) return false;
  if (where.createdAt?.gt && !gt(l.createdAt, where.createdAt.gt)) return false;
  if (where.OR && !where.OR.some((c: any) => (c.expiresAt === null ? l.expiresAt === null : gt(l.expiresAt, c.expiresAt.gt)))) return false;
  return true;
};

const mockPrisma: any = {
  subscriptionPayment: {
    findFirst: jest.fn(async ({ where }: any) => payments.find(p => p.stripePaymentIntentId === where.stripePaymentIntentId) ?? null),
    findUnique: jest.fn(async ({ where }: any) => payments.find(p => p.id === where.id) ?? null),
    update: jest.fn(async ({ where, data }: any) => Object.assign(payments.find(p => p.id === where.id)!, data)),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = payments.filter(p => p.id === where.id && (!where.currentPeriodEnd || gt(p.currentPeriodEnd, where.currentPeriodEnd.gt)));
      hit.forEach(p => Object.assign(p, data));
      return { count: hit.length };
    }),
  },
  userLicense: {
    findMany: jest.fn(async ({ where }: any) => licenses.filter(l => matchesLicense(l, where))),
    update: jest.fn(async ({ where, data }: any) => Object.assign(licenses.find(l => l.id === where.id)!, data)),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = licenses.filter(l => matchesLicense(l, where));
      hit.forEach(l => Object.assign(l, data));
      return { count: hit.length };
    }),
  },
  $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(mockPrisma)),
};

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const mockNotifyUser = jest.fn();
jest.mock('../src/services/notificationService', () => ({
  notifyUser: (...args: unknown[]) => mockNotifyUser(...args),
}));

const { handlePlanChargeRefunded } = require('../src/services/planRefundService') as typeof import('../src/services/planRefundService');

const now = new Date('2026-12-10T12:00:00Z');
const day = 24 * 60 * 60 * 1000;
const charge = (intent: string, over: Partial<{ refunded: boolean; amount: number; amount_refunded: number }> = {}) =>
  ({ id: 'ch_1', payment_intent: intent, refunded: true, amount: 999, amount_refunded: 999, ...over }) as any;

const payment = (id: string, over: Partial<Payment> = {}): Payment => ({
  id, userId: 'user-1', planName: 'Monthly', status: 'COMPLETED', durationMonths: 1,
  currentPeriodEnd: null, cancelAtPeriodEnd: false, stripePaymentIntentId: `pi_${id}`, ...over,
});
const license = (id: string, paymentId: string, createdAt: string, expiresAt: string, over: Partial<License> = {}): License => ({
  id, userId: 'user-1', paymentId, appStoreEntitlementKey: null, createdAt: new Date(createdAt), expiresAt: new Date(expiresAt), ...over,
});

describe('Stripe plan refunds', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    payments = [];
    licenses = [];
  });

  it('ends the plan now and tells the user on a full refund', async () => {
    payments = [payment('p1', { currentPeriodEnd: new Date('2027-01-01T00:00:00Z'), cancelAtPeriodEnd: true })];
    licenses = [license('l1', 'p1', '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z')];

    expect(await handlePlanChargeRefunded(charge('pi_p1'), now)).toBe(true);

    expect(licenses[0].expiresAt).toEqual(now);
    expect(payments[0]).toMatchObject({ status: 'REFUNDED', currentPeriodEnd: now, cancelAtPeriodEnd: false });
    expect(mockNotifyUser).toHaveBeenCalledWith('user-1', expect.objectContaining({
      title: 'Plan payment refunded',
      data: { screen: '/(main)/subscriptionPlans' },
    }));
  });

  it('keeps the plan on a partial refund', async () => {
    payments = [payment('p1')];
    licenses = [license('l1', 'p1', '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z')];

    expect(await handlePlanChargeRefunded(charge('pi_p1', { refunded: false, amount_refunded: 300 }), now)).toBe(true);

    expect(licenses[0].expiresAt).toEqual(new Date('2027-01-01T00:00:00Z'));
    expect(payments[0].status).toBe('COMPLETED');
    expect(mockNotifyUser).not.toHaveBeenCalled();
  });

  it('applies a refund once, however often Stripe sends it', async () => {
    payments = [payment('p1')];
    licenses = [license('l1', 'p1', '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z')];

    await handlePlanChargeRefunded(charge('pi_p1'), now);
    await handlePlanChargeRefunded(charge('pi_p1'), new Date(now.getTime() + day));

    expect(licenses[0].expiresAt).toEqual(now);
    expect(mockNotifyUser).toHaveBeenCalledTimes(1);
  });

  it('moves a plan bought early back by the refunded plan\'s unused time', async () => {
    // p1: 1 Dec - 1 Jan (refunded on 10 Dec, 22 days unused). p2 bought early: 1 Jan - 1 Feb.
    payments = [payment('p1'), payment('p2', { currentPeriodEnd: new Date('2027-02-01T00:00:00Z') })];
    licenses = [
      license('l1', 'p1', '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'),
      license('l2', 'p2', '2026-12-05T00:00:00Z', '2027-02-01T00:00:00Z'),
    ];

    await handlePlanChargeRefunded(charge('pi_p1'), now);

    const unused = new Date('2027-01-01T00:00:00Z').getTime() - now.getTime();
    const moved = new Date(new Date('2027-02-01T00:00:00Z').getTime() - unused);
    expect(licenses[1].expiresAt).toEqual(moved);
    expect(payments[1].currentPeriodEnd).toEqual(moved);
  });

  it('leaves Apple plans and plans that already ended alone', async () => {
    payments = [payment('p1'), payment('apple')];
    licenses = [
      license('l1', 'p1', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z'), // over before the refund
      license('l2', 'apple', '2026-12-05T00:00:00Z', '2027-02-01T00:00:00Z', { appStoreEntitlementKey: 'user-1:vip' }),
    ];

    await handlePlanChargeRefunded(charge('pi_p1'), now);

    expect(licenses[0].expiresAt).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(licenses[1].expiresAt).toEqual(new Date('2027-02-01T00:00:00Z'));
    expect(payments[0].status).toBe('REFUNDED');
  });

  it('ignores charges that are not plan payments', async () => {
    expect(await handlePlanChargeRefunded(charge('pi_unknown'), now)).toBe(false);
    expect(await handlePlanChargeRefunded({ id: 'ch_2', payment_intent: null } as any, now)).toBe(false);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });
});
