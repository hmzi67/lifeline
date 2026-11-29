import { dailyCalorieTarget } from '../src/utils/calorieTarget';
import { problemsOf } from '../src/utils/dietPlanProblems';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

const now = new Date('2026-11-30T00:00:00Z');
const body = { goal: 'Lose weight', gender: 'female', dateOfBirth: new Date('1996-11-30'), height: 169, heightUnit: '169cm', weight: 79, weightUnit: '79kg', typicalDayType: 'At Office' };
const target = (change: object = {}) => dailyCalorieTarget({ ...body, ...change }, now);

describe('dailyCalorieTarget', () => {
  it('works from sex, age, height, weight, day and goal', () => {
    // 10x79 + 6.25x169 - 5x30 - 161 = 1535.25; x1.3 = 1995.8; losing 0.5% of 79 kg a week = -434.5.
    expect(target()).toBe(1560);
    expect(target({ goal: 'Manage Stress' })).toBe(2000);
    expect(target({ goal: 'Gain Weight' })).toBe(2270);
    expect(target({ gender: 'male' })).toBe(1780);
    expect(target({ typicalDayType: 'Working Physically' })).toBe(2020);
  });

  it('counts the birthday', () => {
    expect(target({ goal: null, dateOfBirth: new Date('1996-12-01') })).toBe(2000);
    expect(target({ goal: null, dateOfBirth: new Date('1966-11-30') })).toBe(1800);
  });

  it('never goes under the safe minimum', () => {
    expect(target({ weight: 45, height: 150, heightUnit: 'cm', weightUnit: 'kg', dateOfBirth: new Date('1950-01-01') })).toBe(1200);
    expect(target({ gender: 'male', weight: 60, height: 160, heightUnit: 'cm', weightUnit: 'kg', dateOfBirth: new Date('1940-01-01') })).toBe(1500);
  });

  it('gives minors and underweight people no deficit', () => {
    expect(target({ dateOfBirth: new Date('2010-01-01') })).toBe(target({ dateOfBirth: new Date('2010-01-01'), goal: null }));
    expect(target({ weight: 48, weightUnit: 'kg' })).toBe(target({ weight: 48, weightUnit: 'kg', goal: null }));
  });

  it('reads values saved in other units', () => {
    expect(target({ weight: 174.17, weightUnit: 'lbs' })).toBe(1560);
    expect(target({ heightUnit: '5.5ft' })).toBe(1560);
  });

  it('says nothing without usable answers', () => {
    for (const missing of [{ weight: null }, { height: null }, { dateOfBirth: null }, { weight: 5 }, { height: 20 }, { dateOfBirth: new Date('2030-01-01') }, { dateOfBirth: new Date('1880-01-01') }, { weightUnit: 'stone' }]) {
      expect(target(missing)).toBeNull();
    }
    expect(dailyCalorieTarget(null, now)).toBeNull();
  });
});

describe('problemsOf a diet plan', () => {
  const meal = (calories: number | null, macros = true) => ({ calories, protein: macros ? 10 : null, carbs: macros ? 10 : null, fats: macros ? 5 : null });
  const plan = (calories: number | null, ...days: ReturnType<typeof meal>[][]) => ({ calories, caloriesMin: null, caloriesMax: null, dietPlanDays: days.map((dietPlanMeals, i) => ({ dayNumber: i + 1, dietPlanMeals })) });

  it('finds days that do not add up and missing macros', () => {
    expect(problemsOf(plan(1500, [meal(2000, false)], [meal(1500)]))).toEqual([
      'The meals add up to 2000 kcal on 1 of 2 days, but the plan says 1500.',
      '1 of 2 meals have no protein, carbs or fat.',
    ]);
  });
  it('allows rounding, and uses the range when there is one', () => {
    expect(problemsOf(plan(1500, [meal(1425)], [meal(1575)]))).toEqual([]);
    expect(problemsOf(plan(1500, [meal(1424)]))).toHaveLength(1);
    expect(problemsOf({ ...plan(1500, [meal(1400)]), caloriesMin: 1400, caloriesMax: 1600 })).toEqual([]);
    expect(problemsOf({ ...plan(1500, [meal(1399)]), caloriesMin: 1400, caloriesMax: 1600 })).toHaveLength(1);
  });
  it('treats zero as a value and no calories as a problem', () => {
    expect(problemsOf(plan(1500, [{ calories: 1500, protein: 0, carbs: 0, fats: 0 }]))).toEqual([]);
    expect(problemsOf(plan(null, [meal(1500)]))).toEqual(['The plan has no daily calories.']);
    expect(problemsOf(plan(1500))).toEqual([]);
  });
});
