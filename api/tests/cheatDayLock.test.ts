export {};

const mockPrisma: any = {
  user: { findUnique: jest.fn() },
  cheatDay: { create: jest.fn() },
};
const mockEligibility = jest.fn();
const mockTimeZone = jest.fn();

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('../src/config/database', () => ({ prisma: mockPrisma }));
jest.mock('../src/services/cheatDayEligibility', () => ({
  cheatDayEligibility: (...args: unknown[]) => mockEligibility(...args),
  // The date check is real; the tests' dates are within a day of the faked clock.
  cheatDayDate: jest.requireActual('../src/services/cheatDayEligibility').cheatDayDate,
  localDayOf: jest.requireActual('../src/services/cheatDayEligibility').localDayOf,
  cheatEntryDay: jest.requireActual('../src/services/cheatDayEligibility').cheatEntryDay,
  userTimeZone: (...args: unknown[]) => mockTimeZone(...args),
  MAX_CHEAT_ENTRY_KCAL: 5000,
}));

beforeAll(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-11-29T10:00:00Z')));
afterAll(() => jest.useRealTimers());

const { logCheatDay } = require('../src/controllers/cheatDayController') as typeof import('../src/controllers/cheatDayController');

const mockResponse = () => {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

const request = (body: Record<string, unknown>) =>
  ({ body: { userId: 'u1', foodName: 'Burger', calories: 500, ...body }, user: { id: 'u1' }, protocol: 'https', get: () => 'x' }) as any;

beforeEach(() => {
  mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1' });
  mockPrisma.cheatDay.create.mockReset().mockResolvedValue({ id: 'cd1' });
  mockEligibility.mockReset();
  mockTimeZone.mockReset().mockResolvedValue(null);
});

describe('logCheatDay', () => {
  it('refuses a cheat meal until the week of following the plan is done', async () => {
    mockEligibility.mockResolvedValue({ eligible: false, streakDays: 2, required: 7, hasActivePlan: true });
    const res = mockResponse();

    await logCheatDay(request({ date: '2026-11-29' }), res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code: 'CHEAT_DAY_LOCKED',
      message: 'Follow your diet plan for 5 more days to unlock your cheat day.',
    }));
    expect(mockPrisma.cheatDay.create).not.toHaveBeenCalled();
  });

  it('asks for a diet plan when there is none', async () => {
    mockEligibility.mockResolvedValue({ eligible: false, streakDays: 0, required: 7, hasActivePlan: false });
    const res = mockResponse();

    await logCheatDay(request({}), res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Start a diet plan to earn a cheat day.' }));
  });

  it('logs the meal once the cheat day is earned, checking the user\'s local day', async () => {
    mockEligibility.mockResolvedValue({ eligible: true, streakDays: 7, required: 7, hasActivePlan: true });
    const res = mockResponse();

    await logCheatDay(request({ date: '2026-11-29' }), res);

    expect(mockEligibility).toHaveBeenCalledWith('u1', '2026-11-29');
    expect(mockPrisma.cheatDay.create).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('puts a meal from a build that sends no day on the local day of the user, and saves that day', async () => {
    // 01:30 on 30 November in Pakistan is still 29 November in UTC.
    jest.setSystemTime(new Date('2026-11-29T20:30:00Z'));
    mockTimeZone.mockResolvedValue('Asia/Karachi');
    mockEligibility.mockResolvedValue({ eligible: true, streakDays: 7, required: 7, hasActivePlan: true });
    const res = mockResponse();

    await logCheatDay(request({}), res);

    expect(mockEligibility).toHaveBeenCalledWith('u1', '2026-11-30');
    expect(mockPrisma.cheatDay.create.mock.calls[0][0].data.date).toEqual(new Date('2026-11-30T00:00:00Z'));
    jest.setSystemTime(new Date('2026-11-29T10:00:00Z'));
  });
});
