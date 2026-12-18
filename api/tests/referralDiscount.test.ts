export {};

// Referral codes: applied on the app's card checkout (older builds: at email sign-up), and 10% (the code's discount) off the user's first
// card payment only. A coupon is never stacked on top of it: the bigger discount is used.

let users: any[] = [];
let referralCodes: any[] = [];
let referralUsages: any[] = [];
let coupons: any[] = [];
let couponUsages: any[] = [];
let payments: any[] = [];
let licenses: any[] = [];
let intents: Record<string, any> = {};

const matchesStatus = (p: any, status: any) =>
  status === undefined || (typeof status === 'object' ? status.in.includes(p.status) : p.status === status);

const mockDb: any = {
  $queryRaw: jest.fn(async () => []),
  user: {
    findFirst: jest.fn(async () => null),
    findUnique: jest.fn(async ({ where, select }: any) => {
      const user = users.find((u) => u.id === where.id || (where.username && u.username === where.username));
      if (!user) return null;
      if (select?.referredByCode) {
        return { referredByCode: referralCodes.find((r) => r.id === user.referredByCodeId) ?? null };
      }
      return user;
    }),
    create: jest.fn(async ({ data }: any) => {
      const user = { id: 'new-user', roleId: null, referredByCodeId: null, trialUsedAt: null, ...data };
      users.push(user);
      return user;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = users.filter((u) => u.id === where.id && (where.referredByCodeId !== null || u.referredByCodeId === null));
      hit.forEach((u) => Object.assign(u, data));
      return { count: hit.length };
    }),
    update: jest.fn(),
  },
  refreshToken: { create: jest.fn(async ({ data }: any) => data), deleteMany: jest.fn() },
  referralCode: {
    findUnique: jest.fn(async ({ where }: any) =>
      referralCodes.find((r) => (where.id ? r.id === where.id : r.code === where.code)) ?? null),
    update: jest.fn(async ({ where, data }: any) => {
      const code = referralCodes.find((r) => r.id === where.id);
      if (data.currentUses?.increment) code.currentUses += data.currentUses.increment;
      return code;
    }),
  },
  referralUsage: {
    findUnique: jest.fn(async ({ where }: any) => {
      const { referralCodeId, userId } = where.referralCodeId_userId;
      return referralUsages.find((u) => u.referralCodeId === referralCodeId && u.userId === userId) ?? null;
    }),
    upsert: jest.fn(async ({ create }: any) => {
      const usage = { paymentId: null, ...create };
      referralUsages.push(usage);
      return usage;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hit = referralUsages.filter((u) =>
        u.referralCodeId === where.referralCodeId && u.userId === where.userId && u.paymentId === where.paymentId);
      hit.forEach((u) => Object.assign(u, data));
      return { count: hit.length };
    }),
  },
  couponCode: {
    findUnique: jest.fn(async ({ where }: any) =>
      coupons.find((c) => (where.id ? c.id === where.id : c.code === where.code)) ?? null),
    update: jest.fn(async ({ where }: any) => { coupons.find((c) => c.id === where.id).currentUses += 1; }),
  },
  couponUsage: {
    count: jest.fn(async ({ where }: any) => couponUsages.filter((u) => u.couponId === where.couponId && u.userId === where.userId).length),
    findUnique: jest.fn(async ({ where }: any) => {
      const { couponId, paymentId } = where.couponId_paymentId;
      return couponUsages.find((u) => u.couponId === couponId && u.paymentId === paymentId) ?? null;
    }),
    create: jest.fn(async ({ data }: any) => { couponUsages.push(data); }),
  },
  pricingPlan: { findFirst: jest.fn(async () => ({ id: 'plan-1', name: 'basic', price: 60, durationMonths: 12, trialDays: 0 })) },
  subscriptionPayment: {
    findFirst: jest.fn(async ({ where }: any) =>
      payments.find((p) => (!where.id || p.id === where.id)
        && (!where.userId || p.userId === where.userId)
        && (!where.stripeCustomerId || p.stripeCustomerId)
        && matchesStatus(p, where.status)) ?? null),
    findUnique: jest.fn(async ({ where }: any) => payments.find((p) => p.id === where.id) ?? null),
    findMany: jest.fn(async () => payments.filter((p) => p.status === 'PENDING').reverse()),
    create: jest.fn(async ({ data }: any) => {
      const p = { id: 'pay' + (payments.length + 1), currentPeriodEnd: null, ...data };
      payments.push(p);
      return p;
    }),
    update: jest.fn(async ({ where, data }: any) => Object.assign(payments.find((p) => p.id === where.id), data)),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const p = payments.find((x) => x.id === where.id);
      if (p) Object.assign(p, data);
      return { count: p ? 1 : 0 };
    }),
  },
  userLicense: {
    findFirst: jest.fn(async ({ where }: any) => licenses.find((l) => l.paymentId === where.paymentId) ?? null),
    create: jest.fn(async ({ data }: any) => { licenses.push(data); }),
    update: jest.fn(),
  },
};
mockDb.$transaction = jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(mockDb) : Promise.all(arg)));

const mockStripe = {
  customers: { create: jest.fn(async () => ({ id: 'cus_1' })), retrieve: jest.fn(async () => ({ id: 'cus_1' })) },
  paymentMethods: { retrieve: jest.fn(async () => ({ id: 'pm', type: 'card', card: {} })) },
  paymentIntents: {
    create: jest.fn(async (args: any) => {
      const id = 'pi_' + (Object.keys(intents).length + 1);
      intents[id] = { id, client_secret: id + '_secret', status: 'requires_payment_method', amount: args.amount, metadata: args.metadata, payment_method: 'pm' };
      return intents[id];
    }),
    retrieve: jest.fn(async (id: string) => intents[id]),
    cancel: jest.fn(async (id: string) => { intents[id].status = 'canceled'; }),
  },
};

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockDb) }));
jest.mock('stripe', () => ({ __esModule: true, default: jest.fn(() => mockStripe) }));
jest.mock('../src/services/subscriptionAccessService', () => ({ findActiveAppStoreLicense: jest.fn(async () => null) }));
jest.mock('../src/services/emailService', () => ({
  __esModule: true,
  ...jest.requireActual('../src/services/emailService'),
  sendEmailVerificationEmail: jest.fn(async () => undefined),
}));
process.env.STRIPE_SECRET_KEY = 'sk_test_referral';

const { signup } = require('../src/controllers/authController') as typeof import('../src/controllers/authController');
const { createSubscription, confirmSubscriptionPayment } =
  require('../src/controllers/paymentController') as typeof import('../src/controllers/paymentController');
const { getMyReferralDiscount, applyReferralCode } =
  require('../src/controllers/referralController') as typeof import('../src/controllers/referralController');

const call = async (handler: any, body: any, userId?: string) => {
  const res: any = { statusCode: 200 };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: any) => { res.body = b; return res; };
  res.cookie = () => res;
  await handler({ body, user: userId ? { id: userId } : undefined }, res);
  return res;
};

const DOCTOR_CODE = { id: 'ref-1', code: 'DRSMITH', referrerId: 'doctor', discountPercent: 10, maxUses: 5, currentUses: 0, isActive: true, expiresAt: null };
const signupBody = { name: 'New Person', email: 'new@example.test', password: 'a-long-password' };

/** A user who signed up with DRSMITH and has not paid yet. */
const referredUser = () => {
  users.push({ id: 'u1', email: 'u1@example.test', trialUsedAt: null, referredByCodeId: 'ref-1' });
  referralUsages.push({ referralCodeId: 'ref-1', userId: 'u1', paymentId: null });
};
const buy = (couponCode?: string) => call(createSubscription, { pricingPlanId: 'plan-1', ...(couponCode ? { couponCode } : {}) }, 'u1');
const payAndConfirm = async (res: any) => {
  intents[res.body.data.paymentIntentId].status = 'succeeded';
  return call(confirmSubscriptionPayment, { subscriptionId: res.body.data.subscriptionId }, 'u1');
};

beforeEach(() => {
  users = [];
  referralCodes = [{ ...DOCTOR_CODE }];
  referralUsages = [];
  coupons = [];
  couponUsages = [];
  payments = [];
  licenses = [];
  intents = {};
  jest.clearAllMocks();
});

describe('referral code at email sign-up', () => {
  it('refuses an unknown code with a clear message and creates no account', async () => {
    const res = await call(signup, { ...signupBody, referralCode: 'NOPE' });
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/referral code is not valid/i);
    expect(mockDb.user.create).not.toHaveBeenCalled();
  });

  it.each([
    ['inactive', { isActive: false }, /no longer active/],
    ['expired', { expiresAt: new Date(Date.now() - 1000) }, /expired/],
    ['used-up', { currentUses: 5 }, /reached its limit/],
  ])('refuses an %s code', async (_name, change, message) => {
    Object.assign(referralCodes[0], change);
    const res = await call(signup, { ...signupBody, referralCode: 'drsmith' });
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(message);
    expect(mockDb.user.create).not.toHaveBeenCalled();
  });

  it('records a valid code (any case) and counts the use', async () => {
    const res = await call(signup, { ...signupBody, referralCode: ' drsmith ' });
    expect(res.statusCode).toBe(201);
    expect(users[0].referredByCodeId).toBe('ref-1');
    expect(referralCodes[0].currentUses).toBe(1);
    expect(referralUsages).toEqual([{ referralCodeId: 'ref-1', userId: 'new-user', paymentId: null }]);
  });

  it('treats an empty field as no code (the web sign-up sends none)', async () => {
    expect((await call(signup, { ...signupBody, referralCode: '' })).statusCode).toBe(201);
    expect((await call(signup, { ...signupBody, email: 'b@example.test' })).statusCode).toBe(201);
    expect(referralCodes[0].currentUses).toBe(0);
  });
});

describe('referral discount on card payments', () => {
  it('takes 10% off the first payment only, once', async () => {
    referredUser();
    expect((await call(getMyReferralDiscount, {}, 'u1')).body.data).toEqual({ code: 'DRSMITH', discountPercent: 10 });

    const first = await buy();
    expect(mockStripe.paymentIntents.create.mock.calls[0][0].amount).toBe(5400);
    expect(mockStripe.paymentIntents.create.mock.calls[0][0].metadata.referralCode).toBe('DRSMITH');
    expect(payments[0]).toMatchObject({ amount: 54, originalAmount: 60, discountAmount: 6, discountType: 'referral', discountCode: 'DRSMITH' });

    await payAndConfirm(first);
    // Confirming twice (app + webhook) does not change which payment got it.
    await payAndConfirm(first);
    expect(referralUsages[0].paymentId).toBe('pay1');
    expect((await call(getMyReferralDiscount, {}, 'u1')).body.data).toBeNull();

    await buy();
    expect(mockStripe.paymentIntents.create.mock.calls[1][0].amount).toBe(6000);
    expect(mockStripe.paymentIntents.create.mock.calls[1][0].metadata.referralCode).toBeUndefined();
  });

  it('gives nothing to someone who already paid before', async () => {
    referredUser();
    payments.push({ id: 'old', userId: 'u1', status: 'COMPLETED' });
    await buy();
    expect(mockStripe.paymentIntents.create.mock.calls[0][0].amount).toBe(6000);
  });

  it('does not stack a coupon: a bigger coupon is used alone and the referral is not spent', async () => {
    referredUser();
    coupons.push({ id: 'c1', code: 'SAVE20', discountPercent: 20, maxUses: 10, maxUsesPerUser: 1, currentUses: 0, isActive: true, expiresAt: null });
    const res = await buy('save20');
    const intent = mockStripe.paymentIntents.create.mock.calls[0][0];
    expect(intent.amount).toBe(4800); // 20% off, not 20% + 10%
    expect(intent.metadata.couponCode).toBe('SAVE20');
    expect(intent.metadata.referralCode).toBeUndefined();

    await payAndConfirm(res);
    expect(couponUsages).toHaveLength(1);
    expect(referralUsages[0].paymentId).toBeNull();
  });

  it('uses the referral when it is the bigger discount, leaving the coupon unused', async () => {
    referredUser();
    coupons.push({ id: 'c1', code: 'SAVE5', discountPercent: 5, maxUses: 10, maxUsesPerUser: 1, currentUses: 0, isActive: true, expiresAt: null });
    const res = await buy('SAVE5');
    const intent = mockStripe.paymentIntents.create.mock.calls[0][0];
    expect(intent.amount).toBe(5400);
    expect(intent.metadata.couponCode).toBeUndefined();
    expect(intent.metadata.referralCode).toBe('DRSMITH');

    await payAndConfirm(res);
    expect(couponUsages).toHaveLength(0);
    expect(referralUsages[0].paymentId).toBe('pay1');
  });
});

describe('referral code on card checkout (POST /referral-codes/apply)', () => {
  /** A signed-in user with no referral yet who has not paid. */
  const newUser = () => users.push({ id: 'u1', email: 'u1@example.test', trialUsedAt: null, referredByCodeId: null });
  const apply = (code: unknown) => call(applyReferralCode, { code }, 'u1');

  it('records a valid code (any case) like sign-up did, and the first payment gets it', async () => {
    newUser();
    const res = await apply(' drsmith ');
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual({ code: 'DRSMITH', discountPercent: 10 });
    expect(users[0].referredByCodeId).toBe('ref-1');
    expect(referralCodes[0].currentUses).toBe(1);
    expect(referralUsages).toEqual([{ referralCodeId: 'ref-1', userId: 'u1', paymentId: null }]);
    expect((await call(getMyReferralDiscount, {}, 'u1')).body.data).toEqual({ code: 'DRSMITH', discountPercent: 10 });

    await buy();
    expect(mockStripe.paymentIntents.create.mock.calls[0][0].amount).toBe(5400);
  });

  it.each([
    ['unknown', {}, 'NOPE', /referral code is not valid/],
    ['inactive', { isActive: false }, 'DRSMITH', /no longer active/],
    ['expired', { expiresAt: new Date(Date.now() - 1000) }, 'DRSMITH', /expired/],
    ['used-up', { currentUses: 5 }, 'DRSMITH', /reached its limit/],
  ])('refuses an %s code and records nothing', async (_name, change, code, message) => {
    newUser();
    Object.assign(referralCodes[0], change);
    const res = await apply(code);
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(message);
    expect(users[0].referredByCodeId).toBeNull();
    expect(referralUsages).toHaveLength(0);
  });

  it('asks for a code when the field is empty', async () => {
    newUser();
    const res = await apply('  ');
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/enter a referral code/i);
  });

  it('refuses a second code: one referral per user', async () => {
    referredUser();
    referralCodes.push({ ...DOCTOR_CODE, id: 'ref-2', code: 'DRJONES' });
    const res = await apply('DRJONES');
    expect(res.statusCode).toBe(409);
    expect(res.body.message).toMatch(/already used a referral code/);
    expect(users[0].referredByCodeId).toBe('ref-1');
    expect(referralCodes[1].currentUses).toBe(0);
  });

  it.each(['COMPLETED', 'TRIALING', 'REFUNDED'])('refuses after a %s payment: first payment only', async (status) => {
    newUser();
    payments.push({ id: 'old', userId: 'u1', status });
    const res = await apply('DRSMITH');
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/first payment/);
    expect(users[0].referredByCodeId).toBeNull();
    expect(referralCodes[0].currentUses).toBe(0);
  });

  it('allows a code when earlier payments only failed or were left pending', async () => {
    newUser();
    payments.push({ id: 'old', userId: 'u1', status: 'FAILED' }, { id: 'old2', userId: 'u1', status: 'PENDING' });
    expect((await apply('DRSMITH')).statusCode).toBe(200);
  });

  it("refuses the doctor's own code", async () => {
    newUser();
    referralCodes[0].referrerId = 'u1';
    const res = await apply('DRSMITH');
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toMatch(/your own referral code/);
  });

  it('needs a signed-in user', async () => {
    expect((await call(applyReferralCode, { code: 'DRSMITH' })).statusCode).toBe(401);
  });
});
