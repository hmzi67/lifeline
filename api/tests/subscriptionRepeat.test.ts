export {};

let payments: any[] = [];
let licenses: any[] = [];
const mockTx: any = {
  subscriptionPayment: {
    findUnique: jest.fn(async ({ where }: any) => payments.find((p) => p.id === where.id) ?? null),
    update: jest.fn(async ({ where, data }: any) => Object.assign(payments.find((p) => p.id === where.id), data)),
  },
  userLicense: {
    findFirst: jest.fn(async ({ where }: any) => {
      if (where.paymentId) return licenses.find((l) => l.paymentId === where.paymentId) ?? null;
      const notId = where.OR?.[1]?.paymentId?.not;
      return licenses.filter((l) => l.expiresAt > new Date() && l.paymentId !== notId)
        .sort((a, b) => b.expiresAt - a.expiresAt)[0] ?? null;
    }),
    create: jest.fn(async ({ data }: any) => { licenses.push({ id: 'l' + licenses.length, ...data }); }),
    update: jest.fn(),
  },
};
const mockPrisma: any = {
  pricingPlan: { findFirst: jest.fn(async () => ({ id: 'plan-1', name: 'basic', price: 60, durationMonths: 12, trialDays: 0 })) },
  user: { findUnique: jest.fn(async () => ({ id: 'u1', trialUsedAt: null, email: 'a@b.c', stripeCustomerId: 'cus_1' })), update: jest.fn() },
  subscriptionPayment: {
    findFirst: jest.fn(async ({ where }: any) => payments.find((p) => (where.id ? p.id === where.id : p.status === where.status)) ?? null),
    findMany: jest.fn(async () => payments.filter((p) => p.status === 'PENDING').reverse()),
    create: jest.fn(async ({ data }: any) => { const p = { id: 'pay' + (payments.length + 1), currentPeriodEnd: null, ...data }; payments.push(p); return p; }),
    updateMany: jest.fn(async ({ where, data }: any) => { const p = payments.find((x) => x.id === where.id); if (p) Object.assign(p, data); return { count: p ? 1 : 0 }; }),
  },
  $transaction: jest.fn(async (fn: any) => fn(mockTx)),
};
let intents: Record<string, any> = {};
const mockStripe = {
  customers: { create: jest.fn(async () => ({ id: 'cus_1' })), retrieve: jest.fn(async () => ({ id: 'cus_1' })), list: jest.fn(async () => ({ data: [] })) },
  paymentMethods: { retrieve: jest.fn(async () => ({ id: 'pm', type: 'card', card: {} })) },
  paymentIntents: {
    create: jest.fn(async (args: any) => {
      const id = 'pi_' + (Object.keys(intents).length + 1);
      intents[id] = { id, client_secret: id + '_secret', status: 'requires_payment_method', amount: args.amount, metadata: args.metadata, setup_future_usage: args.setup_future_usage ?? null, payment_method: 'pm' };
      return intents[id];
    }),
    retrieve: jest.fn(async (id: string) => intents[id]),
    cancel: jest.fn(async (id: string) => { intents[id].status = 'canceled'; }),
  },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('stripe', () => ({ __esModule: true, default: jest.fn(() => mockStripe) }));
jest.mock('../src/services/subscriptionAccessService', () => ({ findActiveAppStoreLicense: jest.fn(async () => null) }));
process.env.STRIPE_SECRET_KEY = 'sk_test_repeat';
const { createSubscription, confirmSubscriptionPayment } =
  require('../src/controllers/paymentController') as typeof import('../src/controllers/paymentController');

const call = async (handler: any, body: any) => {
  const res: any = { statusCode: 200 };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: any) => { res.body = b; return res; };
  await handler({ body, user: { id: 'u1' } }, res);
  return res;
};
const buy = () => call(createSubscription, { pricingPlanId: 'plan-1' });

beforeEach(() => {
  payments = [];
  licenses = [];
  intents = {};
  jest.clearAllMocks();
});

describe('buying a subscription more than once', () => {
  it('reuses the unpaid checkout on a retry', async () => {
    const first = await buy();
    const second = await buy();
    expect(second.body.data.paymentIntentId).toBe(first.body.data.paymentIntentId);
    expect(second.body.data.subscriptionId).toBe(first.body.data.subscriptionId);
    expect(mockStripe.paymentIntents.create).toHaveBeenCalledTimes(1);
  });

  it('does not keep the card for later charges', async () => {
    await buy();
    expect(mockStripe.paymentIntents.create.mock.calls[0][0].setup_future_usage).toBeUndefined();
  });

  it('grants a paid checkout the app never confirmed instead of charging again', async () => {
    await buy();
    intents.pi_1.status = 'succeeded';
    const again = await buy();
    expect(again.statusCode).toBe(409);
    expect(again.body.code).toBe('ALREADY_PAID');
    expect(licenses).toHaveLength(1);
    expect(mockStripe.paymentIntents.create).toHaveBeenCalledTimes(1);
  });

  it('waits for one still processing', async () => {
    await buy();
    intents.pi_1.status = 'processing';
    expect((await buy()).body.code).toBe('PAYMENT_PROCESSING');
  });

  it('cancels an unpaid checkout whose price changed', async () => {
    await buy();
    mockPrisma.pricingPlan.findFirst.mockResolvedValueOnce({ id: 'plan-1', name: 'basic', price: 50, durationMonths: 12, trialDays: 0 });
    const second = await buy();
    expect(mockStripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_1');
    expect(second.body.data.paymentIntentId).toBe('pi_2');
  });

  it('adds a later purchase after the time already paid for', async () => {
    await buy();
    intents.pi_1.status = 'succeeded';
    await call(confirmSubscriptionPayment, { subscriptionId: 'pay1' });
    const second = await buy();
    intents[second.body.data.paymentIntentId].status = 'succeeded';
    await call(confirmSubscriptionPayment, { subscriptionId: second.body.data.subscriptionId });
    const years = (d: Date) => (d.getTime() - Date.now()) / (365 * 86400000);
    expect(years(licenses[0].expiresAt)).toBeCloseTo(1, 1);
    expect(years(licenses[1].expiresAt)).toBeCloseTo(2, 1);
  });
});

describe('switching from test keys to live keys', () => {
  it('replaces a saved customer and checkout the live account does not know', async () => {
    payments = [{ id: 'old', status: 'PENDING', pricingPlanId: 'plan-1', stripeCustomerId: 'cus_test', stripePaymentIntentId: 'pi_test' }];
    mockPrisma.subscriptionPayment.findFirst.mockImplementationOnce(async () => null) // no running trial
      .mockImplementationOnce(async () => payments[0]); // saved customer
    const missing = Object.assign(new Error('No such object'), { code: 'resource_missing' });
    mockStripe.paymentIntents.retrieve.mockRejectedValueOnce(missing);
    mockStripe.customers.retrieve.mockRejectedValueOnce(missing);

    const res = await buy();

    expect(res.statusCode).toBe(200);
    expect(payments[0].status).toBe('FAILED');
    expect(mockStripe.customers.create).toHaveBeenCalledTimes(1);
  });
});
