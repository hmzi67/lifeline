import { createBatchSchema } from '../src/services/aiGenerator/batchService';
import { calorieGoalWarning, checkDietPlan, goalCalorieRange } from '../src/services/aiGenerator/validate';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

const diet = (settings: object) => createBatchSchema.safeParse({ kind: 'diet', mediaSource: 'ai_generated', planCount: 1, settings: { goals: ['weight_loss'], dietTypes: ['Traditional'], ...settings } });
const exercise = (settings: object) =>
  createBatchSchema.safeParse({ kind: 'exercise', mediaSource: 'ai_generated', planCount: 1, settings: { levels: ['beginner'], focusAreas: ['Full Body'], ...settings } });

describe('calories that suit the goal', () => {
  it('knows where plans for each goal are usually written', () => {
    expect(goalCalorieRange('weight_loss')).toEqual({ min: 1400, max: 2000 });
    expect(goalCalorieRange('weight_gain')).toEqual({ min: 2400, max: 3200 });
    expect(goalCalorieRange('manage_stress')).toEqual({ min: 1800, max: 2400 });
  });

  it('warns in plain words when the calories do not suit the goal', () => {
    expect(calorieGoalWarning('weight_loss', 1500, 1700)).toBeNull();
    expect(calorieGoalWarning('weight_loss', 2700, 2900)).toBe('About 2800 kcal a day is high for a weight-loss plan (usually 1400-2000).');
    expect(calorieGoalWarning('weight_gain', 1500, 1700)).toBe('About 1600 kcal a day is low for a weight-gain plan (usually 2400-3200).');
    expect(calorieGoalWarning('weight_loss')).toBeNull();
  });

  it('never starts a batch under 1200 kcal a day', () => {
    expect(diet({ caloriesMin: 1000, caloriesMax: 1300 }).success).toBe(false);
    expect(diet({ caloriesMin: 1200, caloriesMax: 1400 }).success).toBe(true);
  });
});

describe('plans free of a food', () => {
  const spec = { goal: 'weight_loss', dietType: 'Traditional', days: 1, mealsPerDay: 1, freeFrom: ['Dairy', 'Eggs'] };
  const meal = (name: string, ingredients: string[]) => ({
    mealType: 'Lunch',
    name,
    kcal: 1700,
    protein: 110,
    carbs: 190,
    fat: 55,
    ingredients: ingredients.map((item) => `${item} 100g`),
    ingredientList: ingredients.map((item) => ({ name: item, grams: 100 })),
    missing: [],
  });
  const errors = (name: string, ingredients: string[]) =>
    checkDietPlan(spec, [{ dayNumber: 1, meals: [meal(name, ingredients)] }], ['Lunch']).errors.filter((error) => error.includes('must be free of'));

  it('rejects a meal that holds one of them, by ingredient or by name', () => {
    expect(errors('Chicken tikka with raita', ['chicken breast, cooked', 'raita'])).toEqual([
      'Day 1 "Chicken tikka with raita" contains dairy, and this plan must be free of dairy, eggs. Replace that ingredient or the dish.',
    ]);
    expect(errors('Anda paratha', ['wheat flour', 'oil, vegetable'])).toHaveLength(1);
  });

  it('accepts meals without them, and look-alikes', () => {
    expect(errors('Chana chawal', ['chickpeas, cooked', 'rice, cooked', 'coconut milk'])).toEqual([]);
  });

  it('takes only the foods app users can exclude', () => {
    expect(diet({ freeFrom: ['Dairy', 'Fish'] }).success).toBe(true);
    expect(diet({ freeFrom: ['Peanuts'] }).success).toBe(false);
  });
});

describe('exercise batches', () => {
  it('can be for a goal and a gender', () => {
    const parsed = exercise({ goal: 'weight_loss', gender: 'female', daysPerWeek: 3 });
    expect(parsed.success && parsed.data.kind === 'exercise' && parsed.data.settings.goal).toBe('weight_loss');
    expect(exercise({ goal: 'get_shredded', daysPerWeek: 3 }).success).toBe(false);
  });

  it('give beginners at most 4 workout days a week', () => {
    const tooMany = exercise({ daysPerWeek: 5 });
    expect(tooMany.success).toBe(false);
    expect(!tooMany.success && tooMany.error.issues[0].message).toBe('Beginner plans can have at most 4 workout days a week');
    expect(exercise({ daysPerWeek: 4 }).success).toBe(true);
    expect(exercise({ levels: ['advanced'], daysPerWeek: 6 }).success).toBe(true);
  });
});
