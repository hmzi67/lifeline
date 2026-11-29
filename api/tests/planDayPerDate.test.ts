export {};

const mockPrisma = {
  userActiveDietPlan: { findUnique: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
  dietPlanMeal: { findUnique: jest.fn() },
  dietPlanDay: { findMany: jest.fn() },
  dietMealLog: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
};
jest.mock('../src/config/database.js', () => ({ prisma: mockPrisma }));

const { updateCurrentDay } = require('../src/controllers/userActiveDietPlanController') as typeof import('../src/controllers/userActiveDietPlanController');
const { logMeal } = require('../src/controllers/dietMealLogController') as typeof import('../src/controllers/dietMealLogController');
const { localDayKey, openPlanDay } = require('../src/utils/planDays') as typeof import('../src/utils/planDays');
const { canCompleteChallenge, challengeLastDay } = require('../src/services/challengeTimeline') as typeof import('../src/services/challengeTimeline');

const response = () => {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};
const day = (key: string) => new Date(`${key}T00:00:00Z`);

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date('2026-11-30T09:00:00Z'));
  mockPrisma.userActiveDietPlan.update.mockResolvedValue({});
});
afterEach(() => jest.useRealTimers());

describe('diet plan: one day per date', () => {
  const advance = async (plan: object, body: object) => {
    mockPrisma.userActiveDietPlan.findUnique.mockResolvedValue({ id: 'p', currentDay: 4, dayOpensOn: null, ...plan });
    const res = response();
    await updateCurrentDay({ params: { id: 'p' }, body } as any, res);
    return res.status.mock.calls[0][0];
  };
  const saved = () => mockPrisma.userActiveDietPlan.update.mock.calls[0][0].data;

  it('opens the next day tomorrow', async () => {
    expect(await advance({}, { currentDay: 5, date: '2026-11-30' })).toBe(200);
    expect(saved()).toEqual({ currentDay: 5, dayOpensOn: day('2026-12-01') });
  });

  it('refuses a second day on the same date, and skipping days', async () => {
    expect(await advance({ currentDay: 5, dayOpensOn: day('2026-12-01') }, { currentDay: 6, date: '2026-11-30' })).toBe(409);
    expect(await advance({}, { currentDay: 6, date: '2026-11-30' })).toBe(409);
    expect(mockPrisma.userActiveDietPlan.update).not.toHaveBeenCalled();
  });

  it('allows the next day on the next date', async () => {
    expect(await advance({ currentDay: 5, dayOpensOn: day('2026-11-30') }, { currentDay: 6, date: '2026-11-30' })).toBe(200);
  });

  it('reopens an unticked day and restarts at once', async () => {
    await advance({ currentDay: 5, dayOpensOn: day('2026-12-01') }, { currentDay: 4, date: '2026-11-30' });
    expect(saved()).toEqual({ currentDay: 4, dayOpensOn: null });
  });

  it('ignores a phone clock set ahead', () => {
    expect(localDayKey('2026-11-30')).toBe('2026-11-30');
    expect(localDayKey('2026-12-05')).toBe('2026-11-30');
    expect(localDayKey(undefined)).toBe('2026-11-30');
  });

  it('shows the finished day until the next one opens', () => {
    expect(openPlanDay({ currentDay: 5, dayOpensOn: day('2026-12-01') }, '2026-11-30', 30)).toBe(4);
    expect(openPlanDay({ currentDay: 5, dayOpensOn: day('2026-12-01') }, '2026-12-01', 30)).toBe(5);
    expect(openPlanDay({ currentDay: 31, dayOpensOn: day('2026-12-01') }, '2026-11-30', 30)).toBe(31);
  });

  it("refuses the next day's meals on the date a day was finished", async () => {
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue({ id: 'p', dietId: 'd', currentDay: 5, dayOpensOn: day('2026-12-01') });
    mockPrisma.dietPlanDay.findMany.mockResolvedValue([4, 5].map((n) => ({ id: `day${n}`, dayNumber: n - 3 })));
    const log = async (dayId: string) => {
      mockPrisma.dietPlanMeal.findUnique.mockResolvedValue({ id: 'm', name: 'Dal', calories: 1, day: { id: dayId, dietId: 'd' }, mealType: { name: 'Lunch' } });
      mockPrisma.dietMealLog.findFirst.mockResolvedValue(null);
      mockPrisma.dietMealLog.create.mockImplementation(async ({ data }: any) => data);
      const res = response();
      await logMeal({ user: { id: 'u' }, body: { activePlanId: 'p', mealId: 'm', date: '2026-11-30' } } as any, res);
      return res.status.mock.calls[0][0];
    };
    // Plan day 4 of a two-day menu is menu day 2.
    expect(await log('day5')).toBe(201);
    expect(await log('day4')).toBe(409);
  });
});

describe('challenges are completed on their last day', () => {
  const challenge = { status: 'ACTIVE', scheduledAt: null, startDate: day('2026-11-28'), endDate: null, durationDays: 7 };
  it('knows the last day', () => {
    expect(challengeLastDay(challenge)).toBe('2026-12-04');
    expect(challengeLastDay({ ...challenge, endDate: day('2026-12-10') })).toBe('2026-12-10');
    expect(challengeLastDay({ ...challenge, durationDays: null })).toBeNull();
  });
  it('waits for it', () => {
    expect(canCompleteChallenge(challenge)).toBe(false);
    expect(canCompleteChallenge(challenge, new Date('2026-12-04T09:00:00Z'))).toBe(true);
    expect(canCompleteChallenge({ ...challenge, durationDays: null })).toBe(true);
    expect(canCompleteChallenge({ ...challenge, status: 'COMPLETED' })).toBe(true);
  });
});
