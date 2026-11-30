export {};

const mockPrisma: any = {
  questionnaire: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn() },
  weightLog: { upsert: jest.fn(), findMany: jest.fn() },
};
jest.mock('../src/config/database.js', () => ({ prisma: mockPrisma }));
jest.mock('../src/middleware/authenticate.js', () => ({ __esModule: true, default: (_req: unknown, _res: unknown, next: () => void) => next() }));

const { nextAdjustment, weeklyTrendKg, reviewTargetAdjustment, adjustmentNeedsReset } =
  require('../src/utils/targetAdjustment') as typeof import('../src/utils/targetAdjustment');
const { updateGoal, updateWeight } =
  require('../src/controllers/questionnaireController') as typeof import('../src/controllers/questionnaireController');

const DAY = 86400000;
const now = new Date('2026-11-30T12:00:00Z');

/** Weigh-ins every `every` days over the last `days` days, changing `weeklyKg` a week from `startKg`. */
const series = (weeklyKg: number, { days = 28, every = 2, startKg = 80 } = {}) => {
  const list = [];
  for (let d = days; d >= 0; d -= every) {
    list.push({ date: new Date(now.getTime() - d * DAY), kg: startKg + (weeklyKg / 7) * (days - d) });
  }
  return list;
};
const next = (change: Partial<Parameters<typeof nextAdjustment>[0]> = {}) =>
  nextAdjustment({ mode: 'loss', expectedWeeklyKg: -0.4, weighIns: series(-0.4), current: 0, lastChangedAt: null, now, ...change });

describe('weeklyTrendKg', () => {
  it('fits a straight line through the weigh-ins', () => {
    expect(weeklyTrendKg(series(-0.5))).toBeCloseTo(-0.5, 5);
    // Noise around a flat line stays near zero.
    const noisy = series(0).map((w, i) => ({ ...w, kg: w.kg + (i % 2 ? 0.6 : -0.6) }));
    expect(Math.abs(weeklyTrendKg(noisy)!)).toBeLessThan(0.1);
    expect(weeklyTrendKg([{ date: now, kg: 80 }])).toBeNull();
  });
});

describe('nextAdjustment', () => {
  it('keeps the adjustment while the trend matches the plan', () => {
    expect(next()).toBe(0);
    expect(next({ weighIns: series(-0.25), current: -100 })).toBe(-100);
  });

  it('waits for three weeks of weigh-ins, two a week on average', () => {
    // Stalled, but only two weeks of readings.
    expect(next({ weighIns: series(0, { days: 14 }) })).toBe(0);
    // Stalled over four weeks, but only one reading a week.
    expect(next({ weighIns: series(0, { every: 7 }) })).toBe(0);
    expect(next({ weighIns: [] })).toBe(0);
    // Enough of both: 21 days, every 3 days (8 readings).
    expect(next({ weighIns: series(0, { days: 21, every: 3 }) })).toBe(-100);
  });

  it('changes no more than once in 14 days', () => {
    expect(next({ weighIns: series(0), current: -100, lastChangedAt: new Date(now.getTime() - 10 * DAY) })).toBe(-100);
    expect(next({ weighIns: series(0), current: -100, lastChangedAt: new Date(now.getTime() - 15 * DAY) })).toBe(-200);
  });

  it('lowers the target when weight loss stalls', () => {
    expect(next({ weighIns: series(0) })).toBe(-100);
    // Under half of 0.4 kg a week.
    expect(next({ weighIns: series(-0.15) })).toBe(-100);
    expect(next({ weighIns: series(0.3) })).toBe(-100);
  });

  it('raises the target when weight comes off too fast', () => {
    // Over one and a half times 0.4 kg a week.
    expect(next({ weighIns: series(-0.7) })).toBe(100);
    // Over 1 kg a week is too fast even when the plan expected a lot.
    expect(next({ expectedWeeklyKg: -0.9, weighIns: series(-1.2) })).toBe(100);
    expect(next({ expectedWeeklyKg: -0.9, weighIns: series(-0.95) })).toBe(0);
  });

  it('raises the target when a gain stalls and lowers it when the gain is too quick', () => {
    const gain = { mode: 'gain' as const, expectedWeeklyKg: 0.25 };
    expect(next({ ...gain, weighIns: series(0.05) })).toBe(100);
    expect(next({ ...gain, weighIns: series(0.25) })).toBe(0);
    expect(next({ ...gain, weighIns: series(0.5) })).toBe(-100);
    expect(next({ mode: 'muscle', expectedWeeklyKg: 0.23, weighIns: series(-0.1) })).toBe(100);
  });

  it('moves a steady target against a drift of more than 0.25 kg a week', () => {
    const maintain = { mode: 'maintain' as const, expectedWeeklyKg: 0 };
    expect(next({ ...maintain, weighIns: series(0.2) })).toBe(0);
    expect(next({ ...maintain, weighIns: series(0.35) })).toBe(-100);
    expect(next({ ...maintain, weighIns: series(-0.35) })).toBe(100);
  });

  it('never goes past 300 either way', () => {
    expect(next({ weighIns: series(0), current: -300 })).toBe(-300);
    expect(next({ weighIns: series(-0.8), current: 300 })).toBe(300);
    expect(next({ weighIns: series(-0.8), current: 250 })).toBe(300);
    expect(next({ weighIns: series(-0.8), current: -300 })).toBe(-200);
    // A bad saved value is brought back inside the limits.
    expect(next({ current: 900 })).toBe(300);
  });
});

// A 30-year-old woman, 165 cm, 80 kg, office job, losing weight: about 0.4 kg a week planned.
const answers = {
  id: 'q1', goal: 'Lose weight', gender: 'female', dateOfBirth: new Date('1996-10-30'), height: 165, heightUnit: 'cm',
  weight: 80, weightUnit: 'kg', goalWeight: 70, typicalDayType: 'At Office', calorieAdjustment: 0, calorieAdjustedAt: null,
};
const logs = (weeklyKg: number, unit = 'kg') =>
  series(weeklyKg).map((w) => ({ date: w.date, weight: unit === 'lbs' ? w.kg / 0.45359237 : w.kg, unit }));

describe('reviewTargetAdjustment', () => {
  beforeEach(() => jest.clearAllMocks());

  it('saves a new adjustment when the trend calls for one', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue(answers);
    mockPrisma.weightLog.findMany.mockResolvedValue(logs(0));

    expect(await reviewTargetAdjustment('u1', now)).toBe(-100);
    expect(mockPrisma.questionnaire.update).toHaveBeenCalledWith({ where: { id: 'q1' }, data: { calorieAdjustment: -100, calorieAdjustedAt: now } });
    const where = mockPrisma.weightLog.findMany.mock.calls[0][0].where;
    expect(where.userId).toBe('u1');
    expect(where.date.gte.getTime()).toBe(now.getTime() - 35 * DAY);
  });

  it('reads pounds stored with a bare unit as pounds', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue(answers);
    // 0.4 kg a week in pounds is on track (read as kg it would look like 0.9 kg a week).
    mockPrisma.weightLog.findMany.mockResolvedValue(logs(-0.4, 'lbs'));
    expect(await reviewTargetAdjustment('u1', now)).toBe(0);
    expect(mockPrisma.questionnaire.update).not.toHaveBeenCalled();
  });

  it('saves nothing when the trend is on track, too recent a change, or the safe limits swallow the step', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue(answers);
    mockPrisma.weightLog.findMany.mockResolvedValue(logs(-0.4));
    expect(await reviewTargetAdjustment('u1', now)).toBe(0);

    mockPrisma.questionnaire.findFirst.mockResolvedValue({ ...answers, calorieAdjustment: -100, calorieAdjustedAt: new Date(now.getTime() - 5 * DAY) });
    mockPrisma.weightLog.findMany.mockResolvedValue(logs(0));
    expect(await reviewTargetAdjustment('u1', now)).toBe(-100);

    // At the lowest safe amount already: lowering further would change nothing.
    const low = { ...answers, dateOfBirth: new Date('1956-01-01'), weight: 50, height: 150, goalWeight: 45, typicalDayType: 'Mostly at Home' };
    mockPrisma.questionnaire.findFirst.mockResolvedValue(low);
    expect(await reviewTargetAdjustment('u1', now)).toBe(0);
    expect(mockPrisma.questionnaire.update).not.toHaveBeenCalled();

    mockPrisma.questionnaire.findFirst.mockResolvedValue(null);
    expect(await reviewTargetAdjustment('u1', now)).toBeNull();
  });
});

describe('resetting the adjustment', () => {
  const saved = { ...answers, calorieAdjustment: -100, calorieAdjustedAt: new Date('2026-11-20') };

  it('starts again at 0 when the goal or what the target does changes', () => {
    expect(adjustmentNeedsReset(saved, { goal: 'Gain Weight' }, now)).toBe(true);
    // Reaching the goal weight turns losing into keeping steady.
    expect(adjustmentNeedsReset(saved, { goalWeight: 80 }, now)).toBe(true);
    expect(adjustmentNeedsReset(saved, { goal: 'lose weight' }, now)).toBe(false);
    expect(adjustmentNeedsReset(saved, { weight: 79.5, dateOfBirth: undefined }, now)).toBe(false);
    expect(adjustmentNeedsReset({ ...saved, calorieAdjustment: 0, calorieAdjustedAt: null }, { goal: 'Gain Weight' }, now)).toBe(false);
  });

  const createResponse = () => {
    const response: any = { statusCode: 200, body: null };
    response.status = jest.fn((code: number) => { response.statusCode = code; return response; });
    response.json = jest.fn((body: any) => { response.body = body; return response; });
    return response;
  };

  beforeEach(() => jest.clearAllMocks());

  it('clears it when a new goal is saved', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue(saved);
    mockPrisma.questionnaire.update.mockResolvedValue({ ...saved, goal: 'Gain Weight', calorieAdjustment: 0 });
    const res = createResponse();
    await updateGoal({ user: { id: 'u1' }, body: { goal: 'Gain Weight' } } as any, res);
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.questionnaire.update.mock.calls[0][0].data).toMatchObject({ goal: 'Gain Weight', calorieAdjustment: 0, calorieAdjustedAt: null });
  });

  it('keeps it when the same goal is saved again', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue(saved);
    mockPrisma.questionnaire.update.mockResolvedValue(saved);
    await updateGoal({ user: { id: 'u1' }, body: { goal: 'Lose weight' } } as any, createResponse());
    expect(mockPrisma.questionnaire.update.mock.calls[0][0].data).not.toHaveProperty('calorieAdjustment');
  });
});

describe('weight saves review the target', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reviews after a questionnaire weight save, and a failed review does not fail the save', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue(answers);
    mockPrisma.questionnaire.update.mockResolvedValue(answers);
    mockPrisma.weightLog.findMany.mockResolvedValue(logs(0));
    let res = createRes();
    await updateWeight({ user: { id: 'u1' }, body: { weight: 80 } } as any, res);
    expect(res.statusCode).toBe(200);
    // The weight save itself, then the review saving -100.
    expect(mockPrisma.questionnaire.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ calorieAdjustment: -100 }) }));

    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockPrisma.weightLog.findMany.mockRejectedValue(new Error('db down'));
    res = createRes();
    await updateWeight({ user: { id: 'u1' }, body: { weight: 80 } } as any, res);
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.weightLog.upsert).toHaveBeenCalledTimes(2);
  });
});

describe('POST /weight-logs reviews the target', () => {
  beforeEach(() => jest.clearAllMocks());
  const router = require('../src/routes/weightLogRoutes').default;
  const layer = router.stack.find((l: any) => l.route?.path === '/' && l.route.methods.post);
  const handler = layer.route.stack[layer.route.stack.length - 1].handle;

  it('saves the missed day, then reviews the adjustment', async () => {
    mockPrisma.questionnaire.findFirst.mockResolvedValue(answers);
    mockPrisma.weightLog.upsert.mockResolvedValue({ date: new Date(), weight: 80, unit: 'kg' });
    mockPrisma.weightLog.findMany.mockResolvedValue(logs(0));
    const day = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
    const res = createRes();
    await handler({ user: { id: 'u1' }, body: { date: day, weight: 80 } }, res);
    expect(res.statusCode).toBe(201);
    expect(mockPrisma.questionnaire.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ calorieAdjustment: -100 }) }));

    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockPrisma.weightLog.findMany.mockRejectedValue(new Error('db down'));
    const failed = createRes();
    await handler({ user: { id: 'u1' }, body: { date: day, weight: 80 } }, failed);
    expect(failed.statusCode).toBe(201);
  });
});

function createRes() {
  const response: any = { statusCode: 200, body: null };
  response.status = jest.fn((code: number) => { response.statusCode = code; return response; });
  response.json = jest.fn((body: any) => { response.body = body; return response; });
  return response;
}
