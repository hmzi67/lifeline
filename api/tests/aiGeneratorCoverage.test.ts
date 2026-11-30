export {};

const mockPrisma: any = {
  role: { findFirst: jest.fn() },
  questionnaire: { findMany: jest.fn() },
  dietPlan: { findMany: jest.fn() },
};
jest.mock('../src/config/database', () => ({ prisma: mockPrisma }));

import { calorieLevelsFor, coverageRows, fitFor, planCoverage, planSuitsUser } from '../src/services/aiGenerator/coverage';
import { dailyCalorieTarget } from '../src/utils/calorieTarget';
import { resetAdminRoleCache } from '../src/utils/adminRole';

const row = (rows: ReturnType<typeof coverageRows>, goal: string, gender: string) => rows.find((r) => r.goal === goal && r.gender === gender)!;

describe('which plans a user is shown', () => {
  it('matches goal and gender the way the app lists plans', () => {
    const woman = { goal: 'weight_loss', gender: 'female' as const };
    expect(planSuitsUser({ goal: 'weight_loss', gender: 'female', calories: 1600 }, woman)).toBe(true);
    expect(planSuitsUser({ goal: 'weight_loss', gender: 'all', calories: 1600 }, woman)).toBe(true);
    expect(planSuitsUser({ goal: 'weight_loss', gender: null, calories: 1600 }, woman)).toBe(true);
    expect(planSuitsUser({ goal: 'weight_loss', gender: 'male', calories: 1600 }, woman)).toBe(false);
    expect(planSuitsUser({ goal: 'weight_gain', gender: 'all', calories: 1600 }, woman)).toBe(false);
    // A plan without a goal is listed for everyone; a plan whose name states the goal too.
    expect(planSuitsUser({ goal: null, gender: 'all', calories: 1600 }, woman)).toBe(true);
    expect(planSuitsUser({ goal: 'intermittent_fasting', gender: 'all', calories: 1600, name: 'Weight Loss Plan - Fasting' }, woman)).toBe(true);
  });

  it('calls a plan close within 0.85-1.18x and usable within 0.6-1.67x of the target', () => {
    expect(fitFor(2000, [{ goal: null, gender: null, calories: 1800 }])).toBe('well');
    expect(fitFor(2000, [{ goal: null, gender: null, calories: 1300 }])).toBe('covered');
    expect(fitFor(2000, [{ goal: null, gender: null, calories: 1100 }])).toBe('none');
    expect(fitFor(2000, [{ goal: null, gender: null, calories: 3400 }])).toBe('none');
    expect(fitFor(2000, [{ goal: null, gender: null, calories: null }])).toBe('none');
    expect(fitFor(2000, [{ goal: null, gender: null, calories: 1300 }, { goal: null, gender: null, calories: 2100 }])).toBe('well');
  });
});

describe('calorie levels for the users still missing a close plan', () => {
  it('needs no level when everyone is helped', () => {
    expect(calorieLevelsFor([])).toEqual([]);
  });

  it('puts targets near each other on one level rounded to 100 kcal', () => {
    expect(calorieLevelsFor([1520, 1580, 1610, 1640])).toEqual([{ calories: 1600, users: 4 }]);
  });

  it('picks separate levels for groups far apart, lowest first, counting everyone once', () => {
    const levels = calorieLevelsFor([1300, 1320, 1350, 2600, 2650, 3900]);
    expect(levels.map((l) => l.calories)).toEqual([1300, 2600, 3900]);
    expect(levels.map((l) => l.users)).toEqual([3, 2, 1]);
    expect(levels.reduce((sum, l) => sum + l.users, 0)).toBe(6);
  });

  it('gives each user a close level, and never more than 6 levels', () => {
    const targets = Array.from({ length: 40 }, (_, i) => 1200 + i * 80);
    const levels = calorieLevelsFor(targets);
    expect(levels.length).toBeLessThanOrEqual(6);
    for (const level of levels) {
      expect(level.calories % 100).toBe(0);
      expect(level.calories).toBeGreaterThanOrEqual(1200);
      expect(level.calories).toBeLessThanOrEqual(4500);
    }
    expect(calorieLevelsFor(targets, 2)).toHaveLength(2);
  });
});

describe('the coverage table', () => {
  it('has a row for every diet goal and both genders, with what is covered and what is missing', () => {
    const users = [
      { goal: 'weight_loss', gender: 'female' as const, target: 1500 },
      { goal: 'weight_loss', gender: 'female' as const, target: 1550 },
      { goal: 'weight_loss', gender: 'female' as const, target: 2300 },
      { goal: 'weight_loss', gender: 'female' as const, target: 3400 },
      { goal: 'build_muscle', gender: 'male' as const, target: 3000 },
    ];
    const plans = [
      { goal: 'weight_loss', gender: 'all', calories: 1600 },
      { goal: 'weight_loss', gender: 'male', calories: 2300 },
      { goal: 'weight_gain', gender: 'all', calories: 3000 },
    ];
    const rows = coverageRows(users, plans);
    expect(rows).toHaveLength(12);
    expect(rows.map((r) => r.goal)).toContain('intermittent_fasting');

    const women = row(rows, 'weight_loss', 'female');
    expect(women).toMatchObject({ users: 4, plans: 1, covered: 3, wellCovered: 2, coveredPercent: 75, wellCoveredPercent: 50 });
    // 2300 is only "covered" (1.44x) and 3400 not at all: one level each.
    expect(women.levels).toEqual([
      { calories: 2300, users: 1 },
      { calories: 3400, users: 1 },
    ]);

    const muscleMen = row(rows, 'build_muscle', 'male');
    expect(muscleMen).toMatchObject({ users: 1, plans: 0, covered: 0, wellCovered: 0, coveredPercent: 0 });
    expect(muscleMen.levels).toEqual([{ calories: 3000, users: 1 }]);

    expect(row(rows, 'manage_stress', 'male')).toMatchObject({ users: 0, coveredPercent: 0, levels: [] });
  });
});

describe('reading users and plans', () => {
  const answers = (extra: object) => ({
    userId: 'u1',
    goal: 'Lose weight',
    gender: 'Female',
    dateOfBirth: new Date('1994-03-01'),
    height: 165,
    heightUnit: 'cm',
    weight: 78,
    weightUnit: 'kg',
    goalWeight: 65,
    typicalDayType: 'Office job',
    ...extra,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    resetAdminRoleCache();
    mockPrisma.role.findFirst.mockResolvedValue({ id: 'admin-role' });
  });

  it('counts app users with a target, skips the rest, and leaves admins and drafts out of the query', async () => {
    const now = new Date('2026-11-30');
    const target = dailyCalorieTarget(answers({}), now)!;
    expect(target).toBeGreaterThan(0);
    mockPrisma.questionnaire.findMany.mockResolvedValue([
      answers({}),
      answers({}), // a second questionnaire of the same user
      answers({ userId: 'u2', height: null }), // no target
      answers({ userId: 'u3', gender: 'Prefer not to say' }),
    ]);
    mockPrisma.dietPlan.findMany.mockResolvedValue([{ goal: 'weight_loss', gender: 'all', calories: target, name: 'Slim' }]);

    const coverage = await planCoverage(now);

    expect(coverage.usersCounted).toBe(1);
    expect(coverage.usersSkipped).toBe(2);
    expect(coverage.publishedPlans).toBe(1);
    expect(row(coverage.rows, 'weight_loss', 'female')).toMatchObject({ users: 1, wellCovered: 1, levels: [] });
    const where = mockPrisma.questionnaire.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('admin-role');
    expect(mockPrisma.dietPlan.findMany.mock.calls[0][0].where).toMatchObject({ status: 'published' });
  });
});
