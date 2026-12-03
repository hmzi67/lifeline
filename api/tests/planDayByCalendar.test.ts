export {};

// Diet plans follow the calendar (user decision 2026-12-04): day N on the plan's Nth date.
const mockPrisma = {
  userActiveDietPlan: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  appSetting: { findUnique: jest.fn() },
};
jest.mock('../src/config/database.js', () => ({ prisma: mockPrisma }));

const { calendarPlanDay } = require('../src/utils/planDays') as typeof import('../src/utils/planDays');
const { catchUpDietPlanDay } = require('../src/services/planDayCatchUp') as typeof import('../src/services/planDayCatchUp');
const { updateCurrentDay } = require('../src/controllers/userActiveDietPlanController') as typeof import('../src/controllers/userActiveDietPlanController');

// A 30-day plan with a 7-day menu (one menu day without meals doesn't count).
const diet = (duration: unknown = '30 days', days = 7) => ({
  duration,
  dietPlanDays: [...Array.from({ length: days }, () => ({ _count: { dietPlanMeals: 6 } })), { _count: { dietPlanMeals: 0 } }],
});
// Started 01:53 on 30 Nov in Pakistan (20:53 on 29 Nov UTC).
const plan = (extra: object = {}) => ({ id: 'p', startedAt: new Date('2026-11-29T20:53:15Z'), pausedAt: null, currentDay: 1, diet: diet(), ...extra });
const movedTo = () => mockPrisma.userActiveDietPlan.updateMany.mock.calls[0]?.[0];

beforeEach(() => {
  jest.clearAllMocks();
  // 00:18 on 4 Dec in Pakistan.
  jest.useFakeTimers().setSystemTime(new Date('2026-12-03T19:18:00Z'));
  mockPrisma.appSetting.findUnique.mockResolvedValue({ value: 'Asia/Karachi' });
});
afterEach(() => jest.useRealTimers());

describe('calendarPlanDay', () => {
  it('counts dates from the start, ending one past the plan', () => {
    expect(calendarPlanDay('2026-11-30', '2026-11-30', 30)).toBe(1);
    expect(calendarPlanDay('2026-11-30', '2026-12-04', 30)).toBe(5);
    expect(calendarPlanDay('2026-11-30', '2027-02-01', 30)).toBe(31);
    expect(calendarPlanDay('2026-11-30', '2026-11-20', 30)).toBe(1);
  });
});

describe('catchUpDietPlanDay', () => {
  it("moves an untouched plan to today's day, by the date where the phone is", async () => {
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(plan());
    await catchUpDietPlanDay('u', '2026-12-04');
    expect(movedTo()).toEqual({ where: { id: 'p', currentDay: 1 }, data: { currentDay: 5, dayOpensOn: null } });
  });

  it("uses the phone's date when the app sends none, or a past one", async () => {
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(plan());
    await catchUpDietPlanDay('u');
    expect(movedTo().data.currentDay).toBe(5);
    jest.clearAllMocks();
    mockPrisma.appSetting.findUnique.mockResolvedValue({ value: 'Asia/Karachi' });
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(plan());
    await catchUpDietPlanDay('u', '2026-11-20');
    expect(movedTo().data.currentDay).toBe(5);
  });

  it('never moves a plan back, so a day finished today stays done', async () => {
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(plan({ currentDay: 6, dayOpensOn: new Date('2026-12-05T00:00:00Z') }));
    await catchUpDietPlanDay('u', '2026-12-04');
    expect(mockPrisma.userActiveDietPlan.updateMany).not.toHaveBeenCalled();
  });

  it('leaves a paused plan, and a plan without meals', async () => {
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(plan({ pausedAt: new Date('2026-12-01T00:00:00Z') }));
    await catchUpDietPlanDay('u', '2026-12-04');
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(plan({ diet: diet('30 days', 0) }));
    await catchUpDietPlanDay('u', '2026-12-04');
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(null);
    await catchUpDietPlanDay('u', '2026-12-04');
    expect(mockPrisma.userActiveDietPlan.updateMany).not.toHaveBeenCalled();
  });

  it('finishes a plan once its last day is over', async () => {
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(plan({ diet: diet('3 days', 3) }));
    await catchUpDietPlanDay('u', '2026-12-04');
    expect(movedTo().data.currentDay).toBe(4);
  });
});

describe('going back a day restarts the calendar', () => {
  it('"Start again" makes today day 1, so the plan stays there', async () => {
    mockPrisma.userActiveDietPlan.findUnique.mockResolvedValue({ id: 'p', userId: 'u', endedAt: null, currentDay: 31, dayOpensOn: null });
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(null);
    mockPrisma.userActiveDietPlan.update.mockResolvedValue({});
    const res: any = { status: jest.fn(() => res), json: jest.fn(() => res) };
    await updateCurrentDay({ params: { id: 'p' }, body: { currentDay: 1, date: '2026-12-04' } } as any, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(mockPrisma.userActiveDietPlan.update.mock.calls[0][0].data).toEqual({ currentDay: 1, dayOpensOn: null, startedAt: new Date('2026-12-03T19:18:00Z') });
  });
});

describe('finishedPlanDays', () => {
  const { finishedPlanDays } = require('../src/utils/planDays') as typeof import('../src/utils/planDays');
  const menu = [1, 2].map((n) => ({ dayNumber: n, dietPlanMeals: [{ id: `d${n}-breakfast` }, { id: `d${n}-dinner` }] }));
  const log = (mealId: string, date: string) => ({ mealId, date: new Date(`${date}T00:00:00Z`) });

  it("ticks only days whose meals were all eaten on that day's date", () => {
    const logs = [
      log('d1-breakfast', '2026-11-30'), log('d1-dinner', '2026-11-30'), // day 1: done
      log('d2-breakfast', '2026-12-01'), // day 2: half
      // day 3 (2 Dec, menu day 1 again): skipped
      log('d2-breakfast', '2026-12-03'), log('d2-dinner', '2026-12-03'), // day 4: done
      log('d1-breakfast', '2026-12-04'), log('d1-dinner', '2026-12-04'), // today: not counted here
    ];
    expect(finishedPlanDays(menu, '2026-11-30', 5, logs, '30 days')).toEqual([1, 4]);
  });

  it("doesn't count another day's meals eaten on that date", () => {
    expect(finishedPlanDays(menu, '2026-11-30', 3, [log('d1-breakfast', '2026-12-01'), log('d1-dinner', '2026-12-01')])).toEqual([]);
  });
});
