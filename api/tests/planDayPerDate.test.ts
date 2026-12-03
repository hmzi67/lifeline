export {};

const mockPrisma = {
  userActiveDietPlan: { findUnique: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
  dietPlanMeal: { findUnique: jest.fn() },
  dietPlanDay: { findMany: jest.fn() },
  dietMealLog: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  // No onboarding answers: portions stay as written.
  dietPlan: { findUnique: jest.fn(async () => ({ calories: 1800 })) },
  questionnaire: { findFirst: jest.fn(async (): Promise<object | null> => null) },
};
jest.mock('../src/config/database.js', () => ({ prisma: mockPrisma }));

const { updateCurrentDay } = require('../src/controllers/userActiveDietPlanController') as typeof import('../src/controllers/userActiveDietPlanController');
const { logMeal } = require('../src/controllers/dietMealLogController') as typeof import('../src/controllers/dietMealLogController');
const { localDayKey, menuDayFor, openPlanDay } = require('../src/utils/planDays') as typeof import('../src/utils/planDays');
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
    // Today is day 4 again: the plan's calendar restarts so that it stays there.
    expect(saved()).toEqual({ currentDay: 4, dayOpensOn: null, startedAt: new Date('2026-11-27T09:00:00Z') });
  });

  it('leaves days without meals out of the menu', () => {
    const days = [{ dayNumber: 1, dietPlanMeals: [1] }, { dayNumber: 2, dietPlanMeals: [] }, { dayNumber: 3, dietPlanMeals: [1] }];
    expect([1, 2, 3].map((n) => menuDayFor(days, n)?.dayNumber)).toEqual([1, 3, 1]);
    expect(menuDayFor([{ dayNumber: 1, dietPlanMeals: [] }], 1)).toBeUndefined();
  });

  it.each([[0], [-1], ['abc'], [null], [undefined], [1e9], [5.9]])('refuses or rounds an odd day number: %p', async (value) => {
    const status = await advance({}, { currentDay: value, date: '2026-11-30' });
    expect(status).toBe(value === 5.9 ? 200 : value === 1e9 ? 409 : 400);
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

  // A 30-year-old woman, 165 cm, 67.2 kg, office job, losing weight: 1440 kcal a day.
  const logAtPortion = async (dayMeals: number[]) => {
    mockPrisma.questionnaire.findFirst.mockResolvedValueOnce({
      goal: 'Lose weight', gender: 'female', dateOfBirth: new Date('1996-10-30'), height: 165, heightUnit: '165cm', weight: 67.2, weightUnit: '67kg', typicalDayType: 'At Office',
    });
    mockPrisma.dietPlan.findUnique.mockResolvedValueOnce({ calories: 1750 });
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue({ id: 'p', dietId: 'd', currentDay: 1, dayOpensOn: null });
    const dietPlanMeals = dayMeals.map((calories, index) => ({ id: index ? `other${index}` : 'm', calories }));
    mockPrisma.dietPlanMeal.findUnique.mockResolvedValue({ id: 'm', name: 'Dal', calories: 600, day: { id: 'day1', dietId: 'd', dietPlanMeals }, mealType: { name: 'Lunch' } });
    mockPrisma.dietMealLog.findFirst.mockResolvedValue(null);
    mockPrisma.dietMealLog.create.mockImplementation(async ({ data }: any) => data);
    const res = response();
    await logMeal({ user: { id: 'u' }, body: { activePlanId: 'p', mealId: 'm', date: '2026-11-30', calories: 600 } } as any, res);
    expect(res.status).toHaveBeenCalledWith(201);
    return mockPrisma.dietMealLog.create.mock.calls[0][0].data.calories;
  };

  it("logs a plan meal at the user's portion, whatever the app sends", async () => {
    // Its day adds up to 1750 kcal: x0.82.
    expect(await logAtPortion([600, 500, 650])).toBe(492);
  });

  it("fits the meal with its own day's factor, not the plan's", async () => {
    // The plan says 1750, but this day adds up to 1900: x0.76, so the day still sums to 1440.
    expect(await logAtPortion([600, 650, 650])).toBe(456);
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

describe("a submitted challenge's last day", () => {
  const { submittedEndDate } = require('../src/controllers/challengeController') as typeof import('../src/controllers/challengeController');
  const lastDay = (scheduledAt: string, days: number, startDay?: string) => submittedEndDate(new Date(scheduledAt), days, startDay).toISOString().slice(0, 10);

  it("is counted on the creator's calendar", () => {
    // 1 Dec, 2 AM in Pakistan is still 30 Nov in UTC: seven days end on 7 Dec, not 6 Dec.
    expect(lastDay('2026-11-30T21:00:00Z', 7, '2026-12-01')).toBe('2026-12-07');
    // 30 Nov, 9 PM in New York is already 1 Dec in UTC: seven days end on 6 Dec, not 7 Dec.
    expect(lastDay('2026-12-01T02:00:00Z', 7, '2026-11-30')).toBe('2026-12-06');
    expect(lastDay('2026-12-01T10:00:00Z', 30, '2026-12-01')).toBe('2026-12-30');
  });

  it('falls back to the start time for older app builds, and for a start day that does not fit it', () => {
    expect(lastDay('2026-11-30T21:00:00Z', 7)).toBe('2026-12-06');
    expect(lastDay('2026-12-01T10:00:00Z', 7, '2027-01-15')).toBe('2026-12-07');
  });
});
