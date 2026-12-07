export {};

const countOf = () => ({ count: jest.fn(() => Promise.resolve(0)) });
const mockPrisma: any = {
  user: { findUnique: jest.fn() },
  questionnaire: { findFirst: jest.fn() },
  weightLog: { findFirst: jest.fn(), groupBy: jest.fn(() => Promise.resolve([])), count: jest.fn(() => Promise.resolve(0)) },
  userLicense: { findFirst: jest.fn() },
  subscriptionPayment: { findMany: jest.fn(() => Promise.resolve([])) },
  freeWeekClaim: { findUnique: jest.fn() },
  userActiveDietPlan: { findFirst: jest.fn() },
  userActiveExercisePlan: { findFirst: jest.fn() },
  refreshToken: { groupBy: jest.fn(() => Promise.resolve([])) },
  dietMealLog: { groupBy: jest.fn(() => Promise.resolve([])), count: jest.fn(() => Promise.resolve(0)) },
  foodLog: { groupBy: jest.fn(() => Promise.resolve([])), count: jest.fn(() => Promise.resolve(0)) },
  waterIntakeLog: { groupBy: jest.fn(() => Promise.resolve([])), count: jest.fn(() => Promise.resolve(0)) },
  medicationIntake: { groupBy: jest.fn(() => Promise.resolve([])), count: jest.fn(() => Promise.resolve(0)) },
  userMeditationLog: { groupBy: jest.fn(() => Promise.resolve([])), count: jest.fn(() => Promise.resolve(0)) },
  sleepLog: countOf(),
  fastingLog: countOf(),
  userExerciseProgress: countOf(),
  userChallenge: countOf(),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma), Prisma: {} }));

const { ageOn, getAdminUserDetails, withLastSeen } = require('../src/services/adminUserDetails') as typeof import('../src/services/adminUserDetails');

const NOW = new Date('2026-12-07T10:00:00Z');

const baseUser = {
  id: 'u1',
  email: 'a@b.test',
  displayName: null,
  phone: null,
  password: 'hash',
  googleId: 'g-1',
  subject: null,
  isEmailVerified: true,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  lastActiveAt: null,
  trialUsedAt: null,
  role: { name: 'user' },
  referredByCode: null,
  referralUsages: [{ usedAt: new Date('2026-11-02'), referralCode: { code: 'ALI10' } }],
  referralCodes: [],
  onboardingProgress: { isComplete: true, completedAt: new Date('2026-11-01T00:10:00Z'), lastRoute: null },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue(baseUser);
  mockPrisma.questionnaire.findFirst.mockResolvedValue({
    gender: 'male', dateOfBirth: new Date('2000-12-08'), height: 175, heightUnit: 'cm', weight: 80, weightUnit: 'kg', goalWeight: 72,
    goal: 'weight_loss', dietType: ['Keto'], isDiabetic: false, allergenFood: [], fitnessLevel: 'beginner', bodyFocusArea: ['Arms'],
    physicalLimitations: null, motivationFor: null,
  });
  mockPrisma.weightLog.findFirst.mockResolvedValue({ weight: 78.5, unit: 'kg', date: new Date('2026-12-05') });
  mockPrisma.userLicense.findFirst.mockResolvedValue(null);
  mockPrisma.subscriptionPayment.findMany.mockResolvedValue([]);
  mockPrisma.freeWeekClaim.findUnique.mockResolvedValue({ startedAt: new Date('2026-12-03T00:00:00Z') });
  mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue({
    currentDay: 4, startedAt: new Date('2026-12-03'), pausedAt: null, diet: { name: 'Desi Keto', duration: '30 days' },
  });
  mockPrisma.userActiveExercisePlan.findFirst.mockResolvedValue(null);
  mockPrisma.dietMealLog.count.mockResolvedValue(9);
});

describe('admin user details', () => {
  it('gathers profile answers, free week, plans, referral, sign-in methods and 30-day counts', async () => {
    const details = await getAdminUserDetails('u1', NOW);

    expect(details).toMatchObject({
      signInMethods: ['email', 'google'],
      profile: { gender: 'male', age: 25, goalWeight: 72, latestWeight: { weight: 78.5 } },
      subscription: { vip: false, freeWeek: { active: true } },
      activeDietPlan: { name: 'Desi Keto', currentDay: 4 },
      activeExercisePlan: null,
      referral: { usedCode: 'ALI10', ownCodes: [] },
      activity: { days: 30, meals: 9 },
    });
    // Medication doses count only the ones taken, stored in capitals.
    expect(mockPrisma.medicationIntake.count.mock.calls[0][0].where.status).toBe('TAKEN');
    // Only the open diet plan counts as active.
    expect(mockPrisma.userActiveDietPlan.findFirst.mock.calls[0][0].where).toEqual({ userId: 'u1', endedAt: null });
  });

  it('never sends the password hash or provider ids to the admin', async () => {
    const details: any = await getAdminUserDetails('u1', NOW);
    expect(JSON.stringify(details)).not.toContain('hash');
    expect(details.googleId).toBeUndefined();
    expect(details.password).toBeUndefined();
  });

  it('returns null for an unknown user', async () => {
    mockPrisma.user.findUnique.mockResolvedValueOnce(null);
    expect(await getAdminUserDetails('nope', NOW)).toBeNull();
  });

  it('falls back to the newest sign-in or log when last_active_at was never saved', async () => {
    mockPrisma.refreshToken.groupBy.mockResolvedValueOnce([{ userId: 'u1', _max: { createdAt: new Date('2026-11-20T08:00:00Z') } }]);
    mockPrisma.dietMealLog.groupBy.mockResolvedValueOnce([{ userId: 'u1', _max: { loggedAt: new Date('2026-11-25T08:00:00Z') } }]);
    const details = await getAdminUserDetails('u1', NOW);
    expect(details?.lastActiveAt).toEqual(new Date('2026-11-25T08:00:00Z'));
  });
});

describe('withLastSeen', () => {
  it('keeps a saved last_active_at and only looks up the users without one', async () => {
    const saved = new Date('2026-12-05T00:00:00Z');
    mockPrisma.refreshToken.groupBy.mockResolvedValueOnce([{ userId: 'u2', _max: { createdAt: new Date('2026-11-10T00:00:00Z') } }]);
    const users = await withLastSeen([
      { id: 'u1', lastActiveAt: saved },
      { id: 'u2', lastActiveAt: null },
      { id: 'u3', lastActiveAt: null },
    ]);
    expect(users.map((u) => u.lastActiveAt)).toEqual([saved, new Date('2026-11-10T00:00:00Z'), null]);
    expect(mockPrisma.refreshToken.groupBy.mock.calls[0][0].where).toEqual({ userId: { in: ['u2', 'u3'] } });
  });

  it('does no lookups when everyone has a saved time', async () => {
    await withLastSeen([{ id: 'u1', lastActiveAt: new Date() }]);
    expect(mockPrisma.refreshToken.groupBy).not.toHaveBeenCalled();
  });
});

describe('ageOn', () => {
  it('counts whole years and ignores impossible dates', () => {
    expect(ageOn(new Date('2000-12-07'), NOW)).toBe(26);
    expect(ageOn(new Date('2000-12-08'), NOW)).toBe(25);
    expect(ageOn(null, NOW)).toBeNull();
    expect(ageOn(new Date('2030-01-01'), NOW)).toBeNull();
  });
});

describe('body units', () => {
  it('reads display-form units as already cm/kg and converts bare pounds', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValueOnce({
      gender: 'male', dateOfBirth: null, height: 172.72, heightUnit: '5.8ft', weight: 78.6, weightUnit: '173lbs', goalWeight: 71,
      goal: 'Lose weight', dietType: [], isDiabetic: null, allergenFood: [], fitnessLevel: null, bodyFocusArea: [],
      physicalLimitations: null, motivationFor: null,
    });
    mockPrisma.weightLog.findFirst.mockResolvedValueOnce({ weight: 170, unit: 'lbs', date: new Date('2026-12-05') });
    const details = await getAdminUserDetails('u1', NOW);
    expect(details?.profile).toMatchObject({ heightCm: 172.7, weightKg: 78.6, latestWeight: { kg: 77.1 } });
  });
});

describe('latest payment', () => {
  it('shows the newest completed payment rather than a checkout left pending after it', async () => {
    mockPrisma.subscriptionPayment.findMany.mockResolvedValueOnce([
      { planName: 'basic', amount: 15, method: 'stripe', status: 'PENDING', createdAt: new Date('2026-11-29'), currentPeriodEnd: null },
      { planName: 'BASIC', amount: 15, method: 'stripe', status: 'COMPLETED', createdAt: new Date('2026-11-20'), currentPeriodEnd: null },
    ]);
    const details = await getAdminUserDetails('u1', NOW);
    expect(details?.subscription.latestPayment).toMatchObject({ status: 'COMPLETED', amount: 15 });
  });

  it('falls back to the newest attempt when nothing completed', async () => {
    mockPrisma.subscriptionPayment.findMany.mockResolvedValueOnce([
      { planName: 'basic', amount: null, method: 'stripe', status: 'FAILED', createdAt: new Date('2026-11-29'), currentPeriodEnd: null },
    ]);
    const details = await getAdminUserDetails('u1', NOW);
    expect(details?.subscription.latestPayment).toMatchObject({ status: 'FAILED', amount: null });
  });
});
