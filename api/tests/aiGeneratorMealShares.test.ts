import { balanceMealShares, checkDietPlan, mealKind, mealShareBounds, mealShares, mealSizeText, proteinPer100Kcal } from '../src/services/aiGenerator/validate';
import type { Per100g } from '../src/services/aiGenerator/usda';

const FOODS: Record<string, Per100g> = {
  'rolled oats': { description: 'oats', kcal: 380, protein: 13, carbs: 67, fat: 7 },
  'rice, cooked': { description: 'rice', kcal: 130, protein: 2.7, carbs: 28, fat: 0.3 },
  'chicken breast, cooked': { description: 'chicken', kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
  apple: { description: 'apple', kcal: 52, protein: 0.3, carbs: 14, fat: 0.2 },
  'olive oil': { description: 'oil', kcal: 884, protein: 0, carbs: 0, fat: 100 },
};
const foodOf = (name: string) => FOODS[name] ?? null;

const kcalOf = (ingredients: { name: string; grams: number }[]) => ingredients.reduce((sum, i) => sum + ((foodOf(i.name)?.kcal ?? 0) * i.grams) / 100, 0);

describe('meal size ranges', () => {
  it('knows the kind of each meal type', () => {
    expect(['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Pre-Workout', 'Post-Workout', 'Evening tea'].map(mealKind)).toEqual(['breakfast', 'lunch', 'dinner', 'snack', 'workout', 'workout', 'snack']);
  });

  it('uses the base ranges for a four-meal day, roughly', () => {
    const [b, l, d, s] = mealShareBounds(['Breakfast', 'Lunch', 'Dinner', 'Snack']);
    expect(Math.round(b.low)).toBe(21);
    expect(Math.round(b.high)).toBe(32);
    expect(Math.round(l.low)).toBe(26);
    expect(Math.round(d.high)).toBe(37);
    expect(Math.round(s.low)).toBe(5);
    expect(Math.round(s.high)).toBe(16);
  });

  it('widens the ranges for three meals and narrows them for six, so they can still add up', () => {
    for (const types of [['Breakfast', 'Lunch', 'Dinner'], ['Breakfast', 'Snack', 'Lunch', 'Pre-Workout', 'Post-Workout', 'Dinner']]) {
      const bounds = mealShareBounds(types);
      expect(bounds.reduce((sum, b) => sum + b.low, 0)).toBeLessThan(100);
      expect(bounds.reduce((sum, b) => sum + b.high, 0)).toBeGreaterThan(100);
      expect(bounds.reduce((sum, b) => sum + (b.low + b.high) / 2, 0)).toBeCloseTo(100);
    }
    expect(Math.round(mealShareBounds(['Breakfast', 'Lunch', 'Dinner'])[2].high)).toBe(41);
  });

  it('tells the model the sizes, and the protein rule for weight loss and muscle only', () => {
    expect(mealSizeText('weight_loss')).toMatch(/breakfast about 20-30%.*lunch and dinner 25-35%.*snacks and pre\/post-workout meals 5-15%/);
    expect(mealSizeText('weight_loss')).toMatch(/at least 6 g protein per 100 kcal/);
    expect(mealSizeText('build_muscle')).toMatch(/6 g protein/);
    expect(mealSizeText('modify_diet')).not.toMatch(/protein/);
  });
});

describe('moving calories between meals', () => {
  const plan = (meals: { mealType: string; ingredients: { name: string; grams: number }[] }[]) => ({ name: 'p', days: [{ dayNumber: 1, meals }] });

  it('shrinks a huge dinner and grows a small breakfast, keeping the day total', () => {
    const before = plan([
      { mealType: 'Breakfast', ingredients: [{ name: 'rolled oats', grams: 60 }, { name: 'apple', grams: 100 }] },
      { mealType: 'Lunch', ingredients: [{ name: 'rice, cooked', grams: 200 }, { name: 'chicken breast, cooked', grams: 120 }] },
      { mealType: 'Dinner', ingredients: [{ name: 'rice, cooked', grams: 400 }, { name: 'chicken breast, cooked', grams: 300 }] },
      { mealType: 'Snack', ingredients: [{ name: 'apple', grams: 150 }, { name: 'rolled oats', grams: 10 }] },
    ]);
    const dayBefore = before.days[0].meals.map((m) => ({ kcal: kcalOf(m.ingredients) }));
    expect(Math.round(mealShares(dayBefore)[2])).toBeGreaterThan(50);

    const { plan: after, adjusted } = balanceMealShares(before, foodOf);

    expect(adjusted).toEqual([1]);
    const kcal = after.days[0].meals.map((m) => ({ kcal: kcalOf(m.ingredients) }));
    const total = kcal.reduce((s, m) => s + m.kcal, 0);
    const totalBefore = dayBefore.reduce((s, m) => s + m.kcal, 0);
    expect(Math.abs(total - totalBefore) / totalBefore).toBeLessThan(0.03);
    const bounds = mealShareBounds(['Breakfast', 'Lunch', 'Dinner', 'Snack']);
    mealShares(kcal).forEach((share, i) => {
      expect(share).toBeGreaterThanOrEqual(bounds[i].low - 1);
      expect(share).toBeLessThanOrEqual(bounds[i].high + 1);
    });
    // The dish stays the same: its ingredients keep their proportions (up to rounding).
    const dinner = after.days[0].meals[2].ingredients;
    expect(dinner[0].grams / dinner[1].grams).toBeCloseTo(400 / 300, 1);
  });

  it('leaves a day whose meals are already normal sizes alone', () => {
    const fine = plan([
      { mealType: 'Breakfast', ingredients: [{ name: 'rolled oats', grams: 100 }, { name: 'apple', grams: 100 }] },
      { mealType: 'Lunch', ingredients: [{ name: 'rice, cooked', grams: 300 }, { name: 'chicken breast, cooked', grams: 150 }] },
      { mealType: 'Dinner', ingredients: [{ name: 'rice, cooked', grams: 300 }, { name: 'chicken breast, cooked', grams: 150 }] },
      { mealType: 'Snack', ingredients: [{ name: 'apple', grams: 200 }, { name: 'rolled oats', grams: 20 }] },
    ]);
    const result = balanceMealShares(fine, foodOf);
    expect(result.adjusted).toEqual([]);
    expect(result.plan.days[0]).toBe(fine.days[0]);
  });

  it('never makes an ingredient more than twice its size or past its one-meal limit', () => {
    const tiny = plan([
      { mealType: 'Breakfast', ingredients: [{ name: 'olive oil', grams: 5 }, { name: 'apple', grams: 30 }] },
      { mealType: 'Lunch', ingredients: [{ name: 'rice, cooked', grams: 400 }, { name: 'chicken breast, cooked', grams: 200 }] },
      { mealType: 'Dinner', ingredients: [{ name: 'rice, cooked', grams: 400 }, { name: 'chicken breast, cooked', grams: 200 }] },
    ]);
    const breakfast = balanceMealShares(tiny, foodOf).plan.days[0].meals[0].ingredients;
    expect(breakfast[0].grams).toBeLessThanOrEqual(10);
    expect(breakfast[1].grams).toBeLessThanOrEqual(60);
  });
});

const meal = (mealType: string, name: string, kcal: number, proteinPer100 = 7.5) => ({
  mealType,
  name,
  kcal,
  protein: (kcal * proteinPer100) / 100,
  carbs: (kcal * 0.5) / 4,
  fat: (kcal * (0.5 - (proteinPer100 * 4) / 100)) / 9,
  ingredients: ['rolled oats', 'banana'],
  missing: [],
});
const types = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];

describe('meal sizes our code could not fix', () => {
  const spec = { goal: 'modify_diet', dietType: 'Traditional', caloriesPerDay: 1800, days: 1, mealsPerDay: 3 };

  it('names the meal and its share, in plain words', () => {
    const days = [{ dayNumber: 1, meals: [meal('Breakfast', 'Toast', 150), meal('Lunch', 'Dal chawal', 550), meal('Dinner', 'Karahi', 1100)] }];
    const errors = checkDietPlan(spec, days, types).errors.join('\n');
    expect(errors).toMatch(/Day 1 dinner "Karahi" is 61% of the day's calories; a dinner should be about 29-41%\..*make this dish lighter/);
    expect(errors).toMatch(/Day 1 breakfast "Toast" is 8% of the day's calories; a breakfast should be about 24-35%\..*more filling/);
    expect(errors).not.toMatch(/"Dal chawal" is/);
  });

  it('passes normal meal sizes, and a slightly-off one within a point', () => {
    const days = [{ dayNumber: 1, meals: [meal('Breakfast', 'Oats', 450), meal('Lunch', 'Dal chawal', 600), meal('Dinner', 'Karahi', 750)] }];
    expect(checkDietPlan(spec, days, types).errors).toEqual([]);
    const fourMeals = [{ dayNumber: 1, meals: [meal('Breakfast', 'Oats', 400), meal('Lunch', 'Dal', 600), meal('Dinner', 'Karahi', 600), meal('Snack', 'Fruit', 200)] }];
    expect(checkDietPlan({ ...spec, mealsPerDay: 4 }, fourMeals, types).errors).toEqual([]);
  });
});

describe('protein in every main meal', () => {
  const day = (breakfastProtein: number, snackProtein = 1) => [
    {
      dayNumber: 1,
      meals: [meal('Breakfast', 'Aloo paratha', 450, breakfastProtein), meal('Lunch', 'Chicken pulao', 600), meal('Dinner', 'Daal gosht', 550), meal('Snack', 'Apple', 200, snackProtein)],
    },
  ];
  const spec = (goal: string, dietType = 'Traditional') => ({ goal, dietType, caloriesPerDay: 1800, days: 1, mealsPerDay: 4 });

  it('works out grams of protein per 100 kcal', () => {
    expect(proteinPer100Kcal({ kcal: 500, protein: 30 })).toBe(6);
    expect(proteinPer100Kcal({ kcal: 0, protein: 3 })).toBeNull();
  });

  it('refuses a low-protein breakfast, lunch or dinner for weight loss and muscle building', () => {
    for (const goal of ['weight_loss', 'build_muscle']) {
      const errors = checkDietPlan(spec(goal), day(3), types).errors.join('\n');
      expect(errors).toMatch(/Day 1 breakfast "Aloo paratha" has 3\.0 g protein per 100 kcal; every breakfast, lunch and dinner of this plan needs at least 6 g\. Our code can't add protein/);
      expect(errors).not.toMatch(/"Apple" has/);
    }
  });

  it('accepts exactly 6 g, and suggests only foods the diet type allows', () => {
    expect(checkDietPlan(spec('weight_loss'), day(6), types).errors.filter((e) => /protein per 100 kcal/.test(e))).toEqual([]);
    const vegetarian = checkDietPlan(spec('weight_loss', 'Vegetarian'), day(3), types).errors.find((e) => /protein per 100 kcal/.test(e))!;
    expect(vegetarian).toMatch(/paneer/);
    expect(vegetarian).not.toMatch(/chicken|mutton|fish/);
  });

  it('only warns for other goals', () => {
    const result = checkDietPlan(spec('modify_diet'), day(3), types);
    expect(result.errors.filter((e) => /protein per 100 kcal/.test(e))).toEqual([]);
    expect(result.warnings.join('\n')).toMatch(/Day 1 breakfast "Aloo paratha" is low in protein \(3\.0 g per 100 kcal/);
  });
});
