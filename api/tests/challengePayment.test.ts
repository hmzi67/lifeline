export {};

const mockPrisma: any = {
  challenge: { findUnique: jest.fn() },
  challengeFee: {
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  userChallenge: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), deleteMany: jest.fn() },
  $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(mockPrisma)),
};

jest.mock('@prisma/client', () => {
  class PrismaClientKnownRequestError extends Error {
    constructor(message: string, readonly code: string) {
      super(message);
    }
  }
  return { PrismaClient: jest.fn(() => mockPrisma), Prisma: { PrismaClientKnownRequestError } };
});

const mockVerifySignedTransaction = jest.fn();
const mockGetOrCreateAppAccountToken = jest.fn();
jest.mock('../src/services/appStoreService', () => ({
  verifySignedTransaction: (...args: unknown[]) => mockVerifySignedTransaction(...args),
  getOrCreateAppAccountToken: (...args: unknown[]) => mockGetOrCreateAppAccountToken(...args),
}));

const mockNotifyUser = jest.fn();
jest.mock('../src/services/notificationService', () => ({
  notifyUser: (...args: unknown[]) => mockNotifyUser(...args),
}));

const {
  CHALLENGE_DURATIONS,
  CHALLENGE_PRICES,
  challengePricing,
  challengeProductPrice,
  confirmStripeCheckout,
  handleAppleChallengeNotification,
  handleChallengeChargeRefunded,
  handleChallengePaymentIntent,
  isChallengePrice,
  recordApplePurchase,
  startAppleCheckout,
  startStripeCheckout,
} = require('../src/services/challengePaymentService') as typeof import('../src/services/challengePaymentService');

const openChallenge = (overrides: Record<string, unknown> = {}) => ({
  id: 'challenge-1',
  name: 'Morning Run',
  approvalStatus: 'APPROVED',
  status: 'ACTIVE',
  scheduledAt: null,
  startDate: null,
  endDate: null,
  dailyFee: 1,
  durationDays: 7,
  ...overrides,
});

const stripe = {
  paymentIntents: {
    create: jest.fn(async () => ({ id: 'pi_1', client_secret: 'secret' })),
    retrieve: jest.fn(),
    cancel: jest.fn(async () => ({})),
  },
};

// A tiny in-memory fee table so finalize/replay behaviour is exercised for real.
let fees: any[];
beforeEach(() => {
  fees = [];
  mockPrisma.challenge.findUnique.mockResolvedValue(openChallenge());
  // Paying completes a join request an admin has approved.
  mockPrisma.userChallenge.findFirst.mockResolvedValue({ id: 'uc-1', status: 'APPROVED' });
  mockPrisma.challengeFee.create.mockImplementation(async ({ data }: any) => {
    const fee = { id: `fee-${fees.length + 1}`, providerReference: null, createdAt: new Date(), ...data };
    fees.push(fee);
    return fee;
  });
  mockPrisma.challengeFee.update.mockImplementation(async ({ where, data }: any) => {
    const fee = fees.find((f) => f.id === where.id);
    Object.assign(fee, data);
    return fee;
  });
  mockPrisma.challengeFee.updateMany.mockImplementation(async ({ where, data }: any) => {
    const statusMatches = (status: string) =>
      typeof where.status === 'string' ? status === where.status : status !== where.status.not;
    const fee = fees.find((f) => f.id === where.id && statusMatches(f.status));
    if (!fee) return { count: 0 };
    Object.assign(fee, data);
    return { count: 1 };
  });
  mockPrisma.challengeFee.findUnique.mockImplementation(async ({ where }: any) =>
    fees.find((f) => (where.id ? f.id === where.id : f.providerReference === where.providerReference)) ?? null,
  );
  mockPrisma.challengeFee.findMany.mockImplementation(async () =>
    fees.filter((f) => f.status === 'PENDING' && f.method === 'apple' && !f.providerReference)
      .map((f) => ({ ...f, challenge: openChallenge() })),
  );
  mockPrisma.challengeFee.findFirst.mockImplementation(async ({ where }: any) =>
    fees.find((f) => f.userId === where.userId && f.challengeId === where.challengeId
      && f.method === where.method && f.status === where.status) ?? null,
  );
  mockPrisma.userChallenge.create.mockReset();
  mockPrisma.userChallenge.update.mockReset();
  mockPrisma.userChallenge.deleteMany.mockReset().mockResolvedValue({ count: 1 });
  mockNotifyUser.mockReset();
  mockGetOrCreateAppAccountToken.mockResolvedValue('token-user-1');
});

describe('challengePricing', () => {
  it('charges the entry fee whatever the length and sells it through that price product', () => {
    expect(challengePricing({ entryFee: 25, dailyFee: null, durationDays: 21 }))
      .toEqual({ isPaid: true, price: 25, appleProductId: 'challenge_usd_25' });
    expect(challengePricing({ entryFee: 10, dailyFee: null, durationDays: 45 }))
      .toEqual({ isPaid: true, price: 10, appleProductId: 'challenge_usd_10' });
    expect(challengePricing({ entryFee: 0, dailyFee: 1, durationDays: 7 }))
      .toEqual({ isPaid: false, price: 0, appleProductId: null });
  });

  it('prices a challenge saved before entry fees at daily fee x days', () => {
    expect(challengePricing({ dailyFee: 1, durationDays: 7 })).toEqual({ isPaid: true, price: 7, appleProductId: 'challenge_usd_7' });
    expect(challengePricing({ entryFee: null, dailyFee: 1, durationDays: 30 }).appleProductId).toBe('challenge_usd_30');
    expect(challengePricing({ dailyFee: null, durationDays: 7 })).toEqual({ isPaid: false, price: 0, appleProductId: null });
  });

  it('has no App Store product for a price outside the list', () => {
    expect(challengePricing({ entryFee: 4, dailyFee: null, durationDays: 7 }))
      .toEqual({ isPaid: true, price: 4, appleProductId: null });
    expect(challengePricing({ dailyFee: 1.5, durationDays: 3 }).appleProductId).toBeNull();
    expect(challengePricing({ entryFee: 120, dailyFee: null, durationDays: 30 }).appleProductId).toBeNull();
  });

  it('lists only prices that each have a product, including every user-submitted length', () => {
    expect([...CHALLENGE_PRICES]).toEqual([1, 2, 3, 5, 7, 10, 14, 15, 20, 21, 25, 30, 40, 50, 60, 75, 90, 100]);
    for (const days of CHALLENGE_DURATIONS) expect(isChallengePrice(days)).toBe(true);
  });
});

describe('challengeProductPrice', () => {
  it('reads the price from challenge products only', () => {
    expect(challengeProductPrice('challenge_usd_14')).toBe(14);
    expect(challengeProductPrice('challenge_usd_0')).toBeNull();
    expect(challengeProductPrice('challenge_usd_4')).toBeNull();
    expect(challengeProductPrice('challenge_usd_101')).toBeNull();
    expect(challengeProductPrice('challenge_7_days')).toBeNull();
    expect(challengeProductPrice('com.lifeline.vip.monthly')).toBeNull();
  });
});

describe('Stripe checkout', () => {
  it('charges the server-side price and tags the intent as a challenge fee', async () => {
    const checkout = await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');

    expect(checkout).toMatchObject({ clientSecret: 'secret', amount: 7 });
    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(expect.objectContaining({
      amount: 700,
      metadata: expect.objectContaining({ kind: 'challenge_fee', challengeId: 'challenge-1', userId: 'user-1' }),
    }));
    expect(fees[0]).toMatchObject({ status: 'PENDING', providerReference: 'pi_1', amount: 7 });
  });

  it('refuses free, pending-review and already-joined challenges, and joins not yet approved', async () => {
    mockPrisma.challenge.findUnique.mockResolvedValueOnce(openChallenge({ dailyFee: null }));
    await expect(startStripeCheckout(stripe as any, 'challenge-1', 'user-1')).rejects.toMatchObject({ statusCode: 400 });

    mockPrisma.challenge.findUnique.mockResolvedValueOnce(openChallenge({ approvalStatus: 'PENDING' }));
    await expect(startStripeCheckout(stripe as any, 'challenge-1', 'user-1')).rejects.toMatchObject({ statusCode: 404 });

    mockPrisma.userChallenge.findFirst.mockResolvedValueOnce({ id: 'uc-1', status: 'JOINED' });
    await expect(startStripeCheckout(stripe as any, 'challenge-1', 'user-1')).rejects.toMatchObject({ statusCode: 409 });

    mockPrisma.userChallenge.findFirst.mockResolvedValueOnce({ id: 'uc-1', status: 'PENDING' });
    await expect(startStripeCheckout(stripe as any, 'challenge-1', 'user-1')).rejects.toMatchObject({ statusCode: 403 });

    mockPrisma.userChallenge.findFirst.mockResolvedValueOnce(null);
    await expect(startStripeCheckout(stripe as any, 'challenge-1', 'user-1')).rejects.toMatchObject({ statusCode: 403 });
  });

  describe('a second checkout for the same challenge', () => {
    beforeEach(() => {
      stripe.paymentIntents.create.mockClear();
      stripe.paymentIntents.cancel.mockClear();
    });

    it('reuses the unpaid intent instead of creating another charge', async () => {
      await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');
      stripe.paymentIntents.retrieve.mockResolvedValueOnce({
        id: 'pi_1', status: 'requires_payment_method', amount: 700, client_secret: 'secret',
      });

      const again = await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');

      expect(again).toMatchObject({ paymentIntentId: 'pi_1', clientSecret: 'secret' });
      expect(stripe.paymentIntents.create).toHaveBeenCalledTimes(1);
      expect(fees).toHaveLength(1);
    });

    it('joins instead of charging again when the first payment already went through', async () => {
      await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');
      stripe.paymentIntents.retrieve.mockResolvedValueOnce({ id: 'pi_1', status: 'succeeded', amount: 700 });

      const again = await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');

      expect(again).toEqual({ alreadyPaid: true, amount: 7, currency: 'usd' });
      expect(stripe.paymentIntents.create).toHaveBeenCalledTimes(1);
      expect(fees[0].status).toBe('PAID');
      expect(mockPrisma.userChallenge.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'JOINED', feeId: 'fee-1' }),
      }));
    });

    it('replaces a saved intent the live account does not know', async () => {
      await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');
      stripe.paymentIntents.retrieve.mockRejectedValueOnce(Object.assign(new Error('No such object'), { code: 'resource_missing' }));

      await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');

      expect(fees[0].status).toBe('FAILED');
      expect(stripe.paymentIntents.create).toHaveBeenCalledTimes(2);
    });

    it('refuses while the first payment is still processing', async () => {
      await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');
      stripe.paymentIntents.retrieve.mockResolvedValueOnce({ id: 'pi_1', status: 'processing', amount: 700 });

      await expect(startStripeCheckout(stripe as any, 'challenge-1', 'user-1')).rejects.toMatchObject({ statusCode: 409 });
      expect(stripe.paymentIntents.create).toHaveBeenCalledTimes(1);
    });

    it('cancels an unpaid intent for an old price and starts a new one', async () => {
      await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');
      stripe.paymentIntents.retrieve.mockResolvedValueOnce({
        id: 'pi_1', status: 'requires_payment_method', amount: 500, client_secret: 'secret',
      });
      stripe.paymentIntents.create.mockResolvedValueOnce({ id: 'pi_2', client_secret: 'secret-2' });

      const again = await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');

      expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_1');
      expect(fees[0].status).toBe('FAILED');
      expect(again).toMatchObject({ paymentIntentId: 'pi_2' });
    });
  });

  it('joins once after a verified payment, even when the webhook also arrives', async () => {
    await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');
    const succeeded = { id: 'pi_1', status: 'succeeded', amount: 700, metadata: { kind: 'challenge_fee' } };
    stripe.paymentIntents.retrieve.mockResolvedValue(succeeded);

    await confirmStripeCheckout(stripe as any, 'challenge-1', 'user-1', 'pi_1');
    await handleChallengePaymentIntent(succeeded as any);

    expect(fees[0].status).toBe('PAID');
    expect(mockPrisma.userChallenge.update).toHaveBeenCalledTimes(1);
    expect(mockPrisma.userChallenge.update.mock.calls[0][0]).toMatchObject({
      where: { id: 'uc-1' },
      data: { status: 'JOINED', feeId: 'fee-1' },
    });
  });

  it('does not join on an unfinished or under-paid intent, or for another user', async () => {
    await startStripeCheckout(stripe as any, 'challenge-1', 'user-1');

    stripe.paymentIntents.retrieve.mockResolvedValueOnce({ id: 'pi_1', status: 'processing', amount: 700 });
    await expect(confirmStripeCheckout(stripe as any, 'challenge-1', 'user-1', 'pi_1')).rejects.toMatchObject({ statusCode: 402 });

    stripe.paymentIntents.retrieve.mockResolvedValueOnce({ id: 'pi_1', status: 'succeeded', amount: 100 });
    await expect(confirmStripeCheckout(stripe as any, 'challenge-1', 'user-1', 'pi_1')).rejects.toMatchObject({ statusCode: 400 });

    await expect(confirmStripeCheckout(stripe as any, 'challenge-1', 'user-2', 'pi_1')).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.userChallenge.update).not.toHaveBeenCalled();
  });

  it('leaves subscription payments to the existing webhook handling', async () => {
    expect(await handleChallengePaymentIntent({ id: 'pi_sub', metadata: {} } as any)).toBe(false);
  });
});

describe('App Store purchase', () => {
  const transaction = (overrides: Record<string, unknown> = {}) => ({
    transactionId: 'tx-1',
    productId: 'challenge_usd_7',
    appAccountToken: 'token-user-1',
    ...overrides,
  });

  beforeEach(async () => {
    // startAppleCheckout records a pending fee before StoreKit runs.
    await mockPrisma.challengeFee.create({
      data: { userId: 'user-1', challengeId: 'challenge-1', amount: 7, method: 'apple', status: 'PENDING' },
    });
  });

  it('matches the transaction to the pending fee and joins', async () => {
    mockVerifySignedTransaction.mockResolvedValue(transaction());

    await recordApplePurchase('user-1', 'jws');

    expect(fees[0]).toMatchObject({ status: 'PAID', providerReference: 'tx-1' });
    expect(mockPrisma.userChallenge.update).toHaveBeenCalledTimes(1);
  });

  it('treats a redelivered transaction as already recorded', async () => {
    mockVerifySignedTransaction.mockResolvedValue(transaction());

    await recordApplePurchase('user-1', 'jws');
    await recordApplePurchase('user-1', 'jws');

    expect(mockPrisma.userChallenge.update).toHaveBeenCalledTimes(1);
  });

  it('rejects purchases from another account or for non-challenge products', async () => {
    mockVerifySignedTransaction.mockResolvedValueOnce(transaction({ appAccountToken: 'token-someone-else' }));
    await expect(recordApplePurchase('user-1', 'jws')).rejects.toMatchObject({ statusCode: 409 });

    mockVerifySignedTransaction.mockResolvedValueOnce(transaction({ productId: 'lifeline_vip_monthly' }));
    await expect(recordApplePurchase('user-1', 'jws')).rejects.toMatchObject({ statusCode: 400 });

    expect(mockPrisma.userChallenge.update).not.toHaveBeenCalled();
  });

  it('keeps a paid purchase that no challenge is waiting for, and tells the user', async () => {
    mockVerifySignedTransaction.mockResolvedValue(transaction({ transactionId: 'tx-orphan' }));
    mockPrisma.challengeFee.findMany.mockResolvedValueOnce([]);

    const first = await recordApplePurchase('user-1', 'jws');

    expect(first).toMatchObject({ status: 'UNMATCHED', providerReference: 'tx-orphan', amount: 7 });
    expect(mockPrisma.userChallenge.update).not.toHaveBeenCalled();
    expect(mockNotifyUser).toHaveBeenCalledTimes(1);

    // Redelivered: answered the same way, without a second record or message.
    const again = await recordApplePurchase('user-1', 'jws');
    expect(again).toMatchObject({ status: 'UNMATCHED' });
    expect(fees.filter((f) => f.providerReference === 'tx-orphan')).toHaveLength(1);
    expect(mockNotifyUser).toHaveBeenCalledTimes(1);
  });

  it('takes the user out of the challenge when a recorded purchase is refunded', async () => {
    mockVerifySignedTransaction.mockResolvedValue(transaction());
    await recordApplePurchase('user-1', 'jws');

    mockVerifySignedTransaction.mockResolvedValue(transaction({ revocationDate: Date.now() }));
    const refunded = await recordApplePurchase('user-1', 'jws');

    expect(refunded).toMatchObject({ status: 'REFUNDED' });
    expect(mockPrisma.userChallenge.deleteMany).toHaveBeenCalledWith({ where: { feeId: 'fee-1' } });
  });

  it('does not join on a purchase that was refunded before it was recorded', async () => {
    mockVerifySignedTransaction.mockResolvedValue(transaction({ revocationDate: Date.now() }));

    await expect(recordApplePurchase('user-1', 'jws')).resolves.toMatchObject({ status: 'REFUNDED' });
    expect(mockPrisma.userChallenge.update).not.toHaveBeenCalled();
    expect(fees[0].status).toBe('PENDING');
  });

  it('makes the challenge being paid for the newest pending fee again', async () => {
    const before = fees[0].createdAt;
    await new Promise((resolve) => setTimeout(resolve, 5));

    await startAppleCheckout('challenge-1', 'user-1');

    expect(fees).toHaveLength(1);
    expect(fees[0].createdAt.getTime()).toBeGreaterThan(before.getTime());
  });
});

describe('App Store refund notifications', () => {
  beforeEach(async () => {
    await mockPrisma.challengeFee.create({
      data: { userId: 'user-1', challengeId: 'challenge-1', amount: 7, method: 'apple', status: 'PENDING' },
    });
    mockVerifySignedTransaction.mockResolvedValue({
      transactionId: 'tx-1', productId: 'challenge_usd_7', appAccountToken: 'token-user-1',
    });
    await recordApplePurchase('user-1', 'jws');
  });

  it('refunds the fee and removes the user once, however often Apple sends it', async () => {
    const notification = { productId: 'challenge_usd_7', transactionId: 'tx-1' };

    expect(await handleAppleChallengeNotification(notification, 'REFUND'))
      .toEqual({ handled: true, reason: 'challenge_refunded' });
    await handleAppleChallengeNotification(notification, 'REFUND');

    expect(fees[0].status).toBe('REFUNDED');
    expect(mockPrisma.userChallenge.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('leaves subscriptions and non-refund notifications alone', async () => {
    expect(await handleAppleChallengeNotification({ productId: 'lifeline_vip_monthly', transactionId: 'tx-9' }, 'REFUND'))
      .toBeNull();
    expect(await handleAppleChallengeNotification({ productId: 'challenge_usd_7', transactionId: 'tx-1' }, 'ONE_TIME_CHARGE'))
      .toEqual({ handled: false, reason: 'challenge_purchase' });
    expect(fees[0].status).toBe('PAID');
  });
});

describe('Stripe refunds', () => {
  beforeEach(async () => {
    const fee = await mockPrisma.challengeFee.create({
      data: { userId: 'user-1', challengeId: 'challenge-1', amount: 7, method: 'stripe', status: 'PAID' },
    });
    fee.providerReference = 'pi_1';
  });

  it('removes the user and tells them when a challenge fee is refunded in full', async () => {
    const charge: any = { id: 'ch_1', payment_intent: 'pi_1', refunded: true, amount: 700, amount_refunded: 700 };

    expect(await handleChallengeChargeRefunded(charge)).toBe(true);

    expect(fees[0].status).toBe('REFUNDED');
    expect(mockPrisma.userChallenge.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockNotifyUser).toHaveBeenCalledWith('user-1', expect.objectContaining({ title: 'Challenge payment refunded' }));
  });

  it('keeps the user in after a partial refund, and leaves other charges alone', async () => {
    expect(await handleChallengeChargeRefunded({ payment_intent: 'pi_1', refunded: false, amount: 700, amount_refunded: 100 } as any)).toBe(true);
    expect(fees[0].status).toBe('PAID');
    expect(await handleChallengeChargeRefunded({ payment_intent: 'pi_subscription', refunded: true, amount: 999, amount_refunded: 999 } as any)).toBe(false);
    expect(mockPrisma.userChallenge.deleteMany).not.toHaveBeenCalled();
  });
});
