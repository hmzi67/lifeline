import { portionFactor, scaleAmounts, scaleMeal, scalePlan, scalePlanWithDays, scalePortionSize } from '../src/utils/portionScale';

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

describe('portionFactor', () => {
  it('fits a plan to what the user needs a day', () => {
    // A woman losing weight on 1310 kcal and a 1750 kcal plan eats three quarters of each portion.
    expect(portionFactor(1310, 1750)).toBe(0.75);
    expect(portionFactor(2780, 2400)).toBe(1.16);
  });

  it('leaves the plan alone without a target, without plan calories, or within 3%', () => {
    expect(portionFactor(null, 1750)).toBe(1);
    expect(portionFactor(1750, null)).toBe(1);
    expect(portionFactor(1700, 1750)).toBe(1);
  });

  it('stays within half and double the written portions', () => {
    expect(portionFactor(1200, 2850)).toBe(0.5);
    expect(portionFactor(4500, 1500)).toBe(2);
  });
});

describe('scaling the text', () => {
  it('scales grams and millilitres in a recipe, rounding to 5 g', () => {
    const recipe = 'Ingredients:\n- chicken breast, cooked: 255 g\n- ghee: 11 g\n- milk: 200 ml\n\nInstructions:\n1. Grill for 20 minutes. Serve 2 large rotis.';
    expect(scaleAmounts(recipe, 0.75)).toBe(
      'Ingredients:\n- chicken breast, cooked: 190 g\n- ghee: 8 g\n- milk: 150 ml\n\nInstructions:\n1. Grill for 20 minutes. Serve 2 large rotis.',
    );
  });

  it('scales a portion given in grams, and says how much of any other portion to eat', () => {
    expect(scalePortionSize('510 g', 0.75)).toBe('385 g');
    expect(scalePortionSize('1 large plate', 0.75)).toBe('about 75% of 1 large plate');
    expect(scalePortionSize('1 cup', 0.89)).toBe('about 90% of 1 cup');
    expect(scalePortionSize('1 bowl', 1.32)).toBe('about 130% of 1 bowl');
    expect(scalePortionSize('1 large plate', 1)).toBe('1 large plate');
    expect(scalePortionSize(null, 0.75)).toBeNull();
  });
});

describe('scaling meals and plans', () => {
  const meal = { id: 'm1', name: 'Dal chawal', calories: 600, protein: 25, carbs: 80.4, fats: 15, portionSize: '450 g', recipe: null };

  it('scales calories and macros with the portion', () => {
    expect(scaleMeal(meal, 0.75)).toEqual({ ...meal, calories: 450, protein: 18.8, carbs: 60.3, fats: 11.3, portionSize: '340 g', recipe: null });
    expect(scaleMeal(meal, 1)).toBe(meal);
  });

  it("keeps the plan's own calories next to this user's", () => {
    expect(scalePlan({ id: 'p', calories: 1750, caloriesMin: 1600, caloriesMax: 1900 }, 0.75)).toEqual({
      id: 'p',
      calories: 1313,
      caloriesMin: 1200,
      caloriesMax: 1425,
      baseCalories: 1750,
      portionFactor: 0.75,
    });
  });

  it("shows the user's target as the plan's calories when each day is fitted to it", () => {
    expect(scalePlan({ id: 'p', calories: 1750, caloriesMin: 1600, caloriesMax: 1900 }, 0.82, 1440)).toEqual({
      id: 'p',
      calories: 1440,
      caloriesMin: 1440,
      caloriesMax: 1440,
      baseCalories: 1750,
      portionFactor: 0.82,
    });
    // Within 3% the caption factor stays 1, but the shown calories are still the target.
    expect(scalePlan({ calories: 1470, caloriesMin: null }, 1, 1440)).toMatchObject({ calories: 1440, caloriesMin: null, portionFactor: 1 });
    // Past 0.5-2x the days can't reach the target, so the plan shows what they do add up to.
    expect(scalePlan({ calories: 3000 }, 0.5, 1200).calories).toBe(1500);
  });

  it('scales every meal of every day', () => {
    const plan = scalePlanWithDays({ calories: 2000, dietPlanDays: [{ dayNumber: 1, dietPlanMeals: [meal, { ...meal, calories: 1400 }] }] }, 0.5);
    expect(plan.calories).toBe(1000);
    expect(plan.dietPlanDays[0].dietPlanMeals.map((m) => m.calories)).toEqual([300, 700]);
  });
});
