export {};

const list = () => ({ findMany: jest.fn(() => Promise.resolve([])) });
const mockPrisma: any = {
  dietMealLog: list(),
  foodLog: list(),
  waterIntakeLog: list(),
  sleepLog: list(),
  weightLog: list(),
  fastingLog: list(),
  medicationIntake: list(),
  userMeditationLog: list(),
  userExerciseProgress: list(),
  userChallenge: list(),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma), Prisma: {} }));

const { getAdminUserActivity, ACTIVITY_LIMIT } = require('../src/services/adminUserDetails') as typeof import('../src/services/adminUserDetails');

const NOW = new Date('2026-12-07T10:00:00Z');

beforeEach(() => jest.clearAllMocks());

it('merges every kind of log into one list, newest first, with readable titles', async () => {
  mockPrisma.dietMealLog.findMany.mockResolvedValueOnce([
    { mealName: null, mealType: 'Breakfast', calories: 420, loggedAt: new Date('2026-12-06T04:00:00Z'), meal: { name: 'Aloo paratha' } },
  ]);
  mockPrisma.weightLog.findMany.mockResolvedValueOnce([
    { weight: 78.5, unit: 'kg', date: new Date('2026-12-05'), loggedAt: new Date('2026-12-05T06:00:00Z') },
  ]);
  mockPrisma.sleepLog.findMany.mockResolvedValueOnce([{ durationMinutes: 450, sleepQuality: 'Good', date: new Date('2026-12-06') }]);
  mockPrisma.medicationIntake.findMany.mockResolvedValueOnce([
    { status: 'SKIPPED', doseIndex: 1, recordedAt: new Date('2026-12-06T20:00:00Z'), medication: { name: 'Metformin', dose: '500 mg' } },
  ]);
  mockPrisma.userExerciseProgress.findMany.mockResolvedValueOnce([
    { completedAt: new Date('2026-12-04T17:00:00Z'), progressPercent: 100, exerciseSchedule: { sets: 3, reps: '12', duration: null, exercise: { name: 'Squats' } } },
  ]);
  mockPrisma.userChallenge.findMany.mockResolvedValueOnce([
    { status: 'JOINED', joinedAt: new Date('2026-12-03T09:00:00Z'), requestedAt: new Date('2026-12-03T08:00:00Z'), completedAt: null, challenge: { name: '10k Steps' } },
  ]);

  const items = await getAdminUserActivity('u1', NOW);

  expect(items.map((i) => [i.kind, i.title, i.detail])).toEqual([
    ['medication', 'Skipped Metformin', '500 mg · dose 2'],
    ['meal', 'Plan meal: Aloo paratha', 'Breakfast · 420 kcal'],
    ['sleep', 'Sleep: 7h 30m', 'Good'],
    ['weight', 'Weigh-in: 78.5 kg', null],
    ['workout', 'Workout: Squats', '3 × 12'],
    ['challenge', 'Challenge: 10k Steps', 'joined'],
  ]);
});

it('only asks for the last 30 days, for this user', async () => {
  await getAdminUserActivity('u1', NOW);
  expect(mockPrisma.foodLog.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1', date: { gte: new Date('2026-11-07T00:00:00Z') } });
  expect(mockPrisma.userMeditationLog.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1', completedAt: { gte: new Date('2026-11-07T10:00:00Z') } });
});

it('returns at most the limit, keeping the newest', async () => {
  const many = Array.from({ length: ACTIVITY_LIMIT }, (_, i) => ({
    name: `Food ${i}`, mealType: null, calories: null, source: 'manual', loggedAt: new Date(NOW.getTime() - (i + 1) * 60_000),
  }));
  mockPrisma.foodLog.findMany.mockResolvedValueOnce(many);
  mockPrisma.weightLog.findMany.mockResolvedValueOnce([{ weight: 70, unit: null, date: new Date('2026-12-07'), loggedAt: new Date(NOW) }]);

  const items = await getAdminUserActivity('u1', NOW);
  expect(items).toHaveLength(ACTIVITY_LIMIT);
  expect(items[0].title).toBe('Weigh-in: 70 kg');
  expect(items.at(-1)?.title).toBe(`Food: Food ${ACTIVITY_LIMIT - 2}`);
});

it('leaves out a challenge joined before the window even when its request date is recent', async () => {
  mockPrisma.userChallenge.findMany.mockResolvedValueOnce([
    { status: 'JOINED', joinedAt: new Date('2026-10-23T09:00:00Z'), requestedAt: new Date('2026-11-26T00:00:00Z'), completedAt: null, challenge: { name: 'Old' } },
  ]);
  mockPrisma.waterIntakeLog.findMany.mockResolvedValueOnce([
    { amount: 250, unit: 'ml', drinkType: 'Water', date: new Date('2026-12-05'), loggedAt: new Date('2026-12-05T08:00:00Z') },
  ]);
  const items = await getAdminUserActivity('u1', NOW);
  expect(items.map((i) => [i.title, i.detail])).toEqual([['Water: 250 ml', null]]);
});
