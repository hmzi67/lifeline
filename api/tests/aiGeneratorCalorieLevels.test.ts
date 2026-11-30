export {};

jest.mock('../src/config/database', () => ({ prisma: {} }));

import { buildJobSpecs, calorieLevelRange, createBatchSchema } from '../src/services/aiGenerator/batchService';
import { dailyCalories } from '../src/services/aiGenerator/validate';

const diet = (settings: object, planCount = 3) =>
  createBatchSchema.safeParse({ kind: 'diet', mediaSource: 'ai_generated', planCount, settings: { goals: ['weight_loss'], dietTypes: ['Traditional'], gender: 'female', ...settings } });

describe('a diet batch with several calorie levels', () => {
  it('gives each plan one level as a range of 100 kcal either side', () => {
    const parsed = diet({ calorieLevels: [1300, 1600, 2100] });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const specs = buildJobSpecs(parsed.data);
    expect(specs.map((s) => [s.caloriesMin, s.caloriesMax, s.calorieLevel])).toEqual([
      [1200, 1400, 1300],
      [1500, 1700, 1600],
      [2000, 2200, 2100],
    ]);
    expect(specs.every((s) => s.goal === 'weight_loss' && s.gender === 'female' && s.dietType === 'Traditional' && !('calorieLevels' in s))).toBe(true);
    expect(specs.map((s) => s.variant)).toEqual([1, 1, 1]);
    // Each plan aims for the middle of its range.
    expect(dailyCalories(specs[1] as any).target).toBe(1600);
  });

  it('keeps the range inside 1200-4500', () => {
    expect(calorieLevelRange(1200)).toEqual({ caloriesMin: 1200, caloriesMax: 1300 });
    expect(calorieLevelRange(4500)).toEqual({ caloriesMin: 4400, caloriesMax: 4500 });
  });

  it('goes round the levels again when there are more plans than levels, and takes turns with diet types', () => {
    const parsed = diet({ calorieLevels: [1500, 1800], dietTypes: ['Traditional', 'Vegetarian'] }, 4);
    if (!parsed.success) throw new Error('not parsed');
    const specs = buildJobSpecs(parsed.data);
    expect(specs.map((s) => `${s.calorieLevel} ${s.dietType}`)).toEqual(['1500 Traditional', '1800 Vegetarian', '1500 Traditional', '1800 Vegetarian']);
    expect(specs.map((s) => s.variant)).toEqual([1, 1, 2, 2]);
    expect(specs.map((s) => s.position)).toEqual([1, 2, 3, 4]);
  });

  it('refuses levels together with a min and max, and levels outside 1200-4500', () => {
    expect(diet({ calorieLevels: [1500], caloriesMin: 1400, caloriesMax: 1600 }).success).toBe(false);
    expect(diet({ calorieLevels: [1500], caloriesPerDay: 1500 }).success).toBe(false);
    expect(diet({ calorieLevels: [1100] }).success).toBe(false);
    expect(diet({ calorieLevels: [] }).success).toBe(false);
  });

  it('works as before without levels', () => {
    const parsed = diet({ caloriesMin: 1600, caloriesMax: 1900 }, 2);
    if (!parsed.success) throw new Error('not parsed');
    expect(buildJobSpecs(parsed.data).map((s) => [s.caloriesMin, s.caloriesMax, s.calorieLevel])).toEqual([
      [1600, 1900, undefined],
      [1600, 1900, undefined],
    ]);
  });
});
