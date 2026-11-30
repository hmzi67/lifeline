export {};

jest.mock('../src/config/database', () => ({ prisma: {} }));

import { normalizeExerciseName } from '../src/services/aiGenerator/exerciseTools';
import { per100gFromFood } from '../src/services/aiGenerator/usda';
import { caloriesText, checkDietPlan, checkExercisePlan, dailyCalories, durationMinutes } from '../src/services/aiGenerator/validate';

describe('durations', () => {
  it('reads seconds and minutes', () => {
    expect(durationMinutes('45 sec')).toBe(0.75);
    expect(durationMinutes('2 min')).toBe(2);
    expect(durationMinutes('1.5 minutes')).toBe(1.5);
    expect(durationMinutes('12 reps')).toBeNull();
  });
});

describe('exercise names', () => {
  it('treats spelling variants as the same exercise', () => {
    expect(normalizeExerciseName('Push-Ups')).toBe(normalizeExerciseName('push up'));
    expect(normalizeExerciseName('Lunges')).toBe(normalizeExerciseName('lunge'));
    expect(normalizeExerciseName('Shoulder Presses')).toBe(normalizeExerciseName('shoulder press'));
    expect(normalizeExerciseName('Squat')).not.toBe(normalizeExerciseName('Split Squat'));
  });
});

describe('USDA results', () => {
  it('reads per-100 g values, falling back to Atwater energy', () => {
    const food = {
      description: 'Chicken breast',
      foodNutrients: [
        { nutrientId: 1003, value: 31 },
        { nutrientId: 1004, value: 3.6 },
        { nutrientId: 1005, value: 0 },
        { nutrientId: 2047, value: 165 },
      ],
    };
    expect(per100gFromFood(food)).toEqual({ description: 'Chicken breast', kcal: 165, protein: 31, carbs: 0, fat: 3.6 });
    expect(per100gFromFood({ foodNutrients: [{ nutrientId: 1003, value: 1 }] })).toBeNull();
  });
});

const exercises = new Map([
  // Every day starts with a warm-up (checked), so e1 is one.
  ['e1', { id: 'e1', name: 'Marching in Place', difficulty: 'beginner' }],
  ['e2', { id: 'e2', name: 'Push Up', difficulty: 'beginner' }],
  ['e3', { id: 'e3', name: 'Plank', difficulty: 'beginner' }],
  ['e4', { id: 'e4', name: 'Pistol Squat', difficulty: 'advanced' }],
]);
const spec = { level: 'beginner', focusArea: 'Full Body', weeks: 1, daysPerWeek: 1, minutesPerSession: 10 };
const day = (rows: { exerciseId: string; sets: number; duration: string }[]) => ({
  name: 'Starter',
  description: 'A simple plan',
  weeks: [{ weekNumber: 1, days: [{ dayOfWeek: 'Monday', exercises: rows }] }],
});

describe('exercise plan checks', () => {
  it('passes a plan that matches the request', () => {
    const plan = day([
      { exerciseId: 'e1', sets: 3, duration: '1 min' },
      { exerciseId: 'e2', sets: 3, duration: '1 min' },
      { exerciseId: 'e3', sets: 3, duration: '1 min' },
    ]);
    expect(checkExercisePlan(spec, plan, exercises)).toEqual({ errors: [], warnings: [] });
  });

  it('rejects unknown exercises, repeats, bad durations and the wrong session length', () => {
    const plan = day([
      { exerciseId: 'e1', sets: 3, duration: '1 min' },
      { exerciseId: 'e1', sets: 3, duration: '1 min' },
      { exerciseId: 'nope', sets: 3, duration: '1 min' },
      { exerciseId: 'e2', sets: 3, duration: '12 reps' },
    ]);
    const { errors } = checkExercisePlan(spec, plan, exercises);
    expect(errors.join('\n')).toMatch(/used twice/);
    expect(errors.join('\n')).toMatch(/doesn't exist/);
    expect(errors.join('\n')).toMatch(/must look like/);
  });

  it('counts 30 sec rest per set in session time and says how to fix it', () => {
    // 3 x 3 sets of 30 sec work = 4.5 min work + 4.5 min rest = 9 min: inside 5-14 for a 10 min target.
    const ok = day([
      { exerciseId: 'e1', sets: 3, duration: '30 sec' },
      { exerciseId: 'e2', sets: 3, duration: '30 sec' },
      { exerciseId: 'e3', sets: 3, duration: '30 sec' },
    ]);
    expect(checkExercisePlan(spec, ok, exercises).errors).toEqual([]);
    const short = day([
      { exerciseId: 'e1', sets: 1, duration: '30 sec' },
      { exerciseId: 'e2', sets: 1, duration: '30 sec' },
      { exerciseId: 'e3', sets: 1, duration: '30 sec' },
    ]);
    // A short day is a warning (still saved), with a plain hint.
    const shortCheck = checkExercisePlan(spec, short, exercises);
    expect(shortCheck.errors.join()).toMatch(/is too short: about 3 min, it must be 8-14 min \(add about/);
  });

  it('does not flag a day whose time rounds to the minimum it shows', () => {
    // 20 min target -> refused under 12, short under 15. 10 sets x (55 + 30 sec) = 14.2 min, shown as 14: short.
    // 10 sets x (58 + 30 sec) = 14.67 min, shown as 15: fine. 10 sets x (30 + 30 sec) = 10 min: refused.
    const thirty = { ...spec, level: 'intermediate', minutesPerSession: 20 };
    const rows = (duration: string) => ['e1', 'e2', 'e3', 'e4', 'e5'].map((exerciseId) => ({ exerciseId, sets: 2, duration }));
    const five = new Map([...exercises, ['e5', { id: 'e5', name: 'Lunge', difficulty: 'beginner' }]]);
    const fourteen = checkExercisePlan(thirty, day(rows('55 sec')), five);
    expect(fourteen.errors).toEqual([]);
    expect(fourteen.warnings.join()).toMatch(/about 14 min/);
    expect(checkExercisePlan(thirty, day(rows('30 sec')), five).errors.join()).toMatch(/too short: about 10 min/);
    const rounded = checkExercisePlan(thirty, day(rows('58 sec')), five);
    expect(rounded.errors).toEqual([]);
    expect(rounded.warnings.join()).not.toMatch(/short/);
  });

  it('refuses an advanced exercise in a beginner plan', () => {
    const plan = day([
      { exerciseId: 'e1', sets: 3, duration: '1 min' },
      { exerciseId: 'e4', sets: 3, duration: '1 min' },
      { exerciseId: 'e3', sets: 3, duration: '1 min' },
    ]);
    expect(checkExercisePlan(spec, plan, exercises).errors.join()).toMatch(/"Pistol Squat" is advanced, too hard for a beginner plan/);
  });
});

const meal = (
  name: string,
  kcal: number,
  extra: Partial<{ protein: number; carbs: number; ingredients: string[]; ingredientList: { name: string; grams: number }[]; missing: string[]; mealType: string }> = {},
) => ({
  mealType: 'Breakfast',
  name,
  kcal,
  protein: kcal * 0.3 / 4,
  carbs: kcal * 0.4 / 4,
  fat: kcal * 0.3 / 9,
  ingredients: ['rolled oats', 'banana'],
  missing: [],
  ...extra,
});

describe('diet plan checks', () => {
  const dietSpec = { goal: 'weight_loss', dietType: 'Traditional', caloriesPerDay: 1800, days: 1, mealsPerDay: 2 };

  it('passes a day on target', () => {
    const days = [{ dayNumber: 1, meals: [meal('Oats', 900), meal('Rice bowl', 900, { mealType: 'Lunch' })] }];
    expect(checkDietPlan(dietSpec, days, ['Breakfast', 'Lunch']).errors).toEqual([]);
  });

  it('rejects a day off target and ingredients USDA does not know', () => {
    const days = [{ dayNumber: 1, meals: [meal('Oats', 500, { missing: ['moon cheese'] }), meal('Rice bowl', 500, { mealType: 'Lunch' })] }];
    const errors = checkDietPlan(dietSpec, days, ['Breakfast', 'Lunch']).errors.join('\n');
    expect(errors).toMatch(/within 10% of 1800/);
    expect(errors).toMatch(/moon cheese/);
  });

  it('refuses the same lunch on most days, but not breakfast', () => {
    const spec = { ...dietSpec, days: 3 };
    const plan = (lunches: string[]) =>
      lunches.map((lunch, i) => ({ dayNumber: i + 1, meals: [meal('Oats', 900), meal(lunch, 900, { mealType: 'Lunch' })] }));
    const types = ['Breakfast', 'Lunch'];
    expect(checkDietPlan(spec, plan(['Salan', 'salan', 'Salan']), types).errors.join()).toMatch(/Lunch "Salan" is on 3 of 3 days; use it on at most 2/);
    expect(checkDietPlan(spec, plan(['Salan', 'Salan', 'Dal']), types).errors).toEqual([]);
    expect(checkDietPlan(spec, plan(['Salan', 'Salan', 'Salan']), types, { someDays: true }).errors).toEqual([]);
  });

  it('enforces the diet type', () => {
    const days = [{ dayNumber: 1, meals: [meal('Omelette', 900, { ingredients: ['egg', 'spinach'] }), meal('Chicken bowl', 900, { mealType: 'Lunch', ingredients: ['chicken breast', 'rice'] })] }];
    const vegan = checkDietPlan({ ...dietSpec, dietType: 'Vegan (Plant diet)' }, days, ['Breakfast', 'Lunch']).errors.join('\n');
    expect(vegan).toMatch(/vegan plan can't use/);
    const keto = checkDietPlan({ ...dietSpec, dietType: 'Keto' }, days, ['Breakfast', 'Lunch']).errors.join('\n');
    expect(keto).toMatch(/keto needs 50 g or less/);
  });

  it('does not mistake plant foods for animal ones', () => {
    const veganSpec = { ...dietSpec, dietType: 'Vegan (Plant diet)' };
    const plants = [{ dayNumber: 1, meals: [meal('Baingan bharta', 900, { ingredients: ['eggplant', 'coconut milk', 'onion'] }), meal('Toast', 900, { mealType: 'Lunch', ingredients: ['bread', 'peanut butter', 'butternut squash'] })] }];
    expect(checkDietPlan(veganSpec, plants, ['Breakfast', 'Lunch']).errors.join('\n')).not.toMatch(/vegan plan can't use/);
    const animal = [{ dayNumber: 1, meals: [meal('Baingan', 900, { ingredients: ['eggplant', 'egg, boiled'] }), meal('Toast', 900, { mealType: 'Lunch', ingredients: ['bread', 'butter'] })] }];
    expect(checkDietPlan(veganSpec, animal, ['Breakfast', 'Lunch']).errors.filter((e) => /vegan plan can't use/.test(e))).toHaveLength(2);
  });

  it("keeps every day inside the admin's calorie range, aiming for its middle", () => {
    const rangeSpec = { goal: 'weight_loss', dietType: 'Traditional', caloriesMin: 1600, caloriesMax: 2000, days: 1, mealsPerDay: 2 };
    const day = (kcal: number) => [{ dayNumber: 1, meals: [meal('Oats', kcal / 2), meal('Rice bowl', kcal / 2, { mealType: 'Lunch' })] }];
    expect(checkDietPlan(rangeSpec, day(1620), ['Breakfast', 'Lunch']).errors).toEqual([]);
    expect(checkDietPlan(rangeSpec, day(1990), ['Breakfast', 'Lunch']).errors).toEqual([]);
    expect(checkDietPlan(rangeSpec, day(2100), ['Breakfast', 'Lunch']).errors.join('\n')).toMatch(/2100 kcal; must be between 1600 and 2000 kcal/);
    expect(dailyCalories(rangeSpec).target).toBe(1800);
    expect(caloriesText(rangeSpec)).toBe('1600-2000 kcal a day (every day in this range; aim for about 1800)');
    // Without a range: one number, as before.
    expect(caloriesText(dietSpec)).toBe('1800 kcal a day (each day within 10%)');
  });

  it('leaves room for rounded portions when min and max are the same', () => {
    const exact = { goal: 'weight_loss', dietType: 'Traditional', caloriesMin: 1800, caloriesMax: 1800, days: 1, mealsPerDay: 2 };
    const day = [{ dayNumber: 1, meals: [meal('Oats', 895), meal('Rice bowl', 895, { mealType: 'Lunch' })] }];
    expect(checkDietPlan(exact, day, ['Breakfast', 'Lunch']).errors).toEqual([]);
    expect(dailyCalories(exact)).toMatchObject({ low: 1746, high: 1854 });
  });

  it('checks a single day when one meal was made again', () => {
    const days = [{ dayNumber: 5, meals: [meal('Oats', 900), meal('Rice bowl', 900, { mealType: 'Lunch' })] }];
    expect(checkDietPlan({ ...dietSpec, days: 7 }, days, ['Breakfast', 'Lunch']).errors.join('\n')).toMatch(/must have exactly days/);
    expect(checkDietPlan({ ...dietSpec, days: 7 }, days, ['Breakfast', 'Lunch'], { someDays: true }).errors).toEqual([]);
  });

  it('only suggests foods the diet type allows', () => {
    // 10% protein, on the calorie target.
    const lowProtein = (name: string, extra: Record<string, unknown> = {}) => meal(name, 900, { protein: (900 * 0.1) / 4, carbs: (900 * 0.6) / 4, ...extra });
    const days = [{ dayNumber: 1, meals: [lowProtein('Aloo paratha'), lowProtein('Sabzi chawal', { mealType: 'Lunch' })] }];
    const vegetarian = checkDietPlan({ ...dietSpec, dietType: 'Vegetarian' }, days, ['Breakfast', 'Lunch']).errors.join('\n');
    expect(vegetarian).toMatch(/protein is 10% of calories; this plan needs 20-30%/);
    expect(vegetarian).toMatch(/paneer/);
    expect(vegetarian).not.toMatch(/chicken|mutton|fish|meat/);
    const traditional = checkDietPlan(dietSpec, days, ['Breakfast', 'Lunch']).errors.join('\n');
    expect(traditional).toMatch(/chicken/);
  });

  it('asks for another dish, not other portions, when the calories are still off', () => {
    const days = [{ dayNumber: 1, meals: [meal('Oats', 700), meal('Rice bowl', 700, { mealType: 'Lunch' })] }];
    expect(checkDietPlan(dietSpec, days, ['Breakfast', 'Lunch']).errors.join('\n')).toMatch(/1400 kcal; must be within 10% of 1800 kcal\..*add a dish or a snack/);
  });

  it('rejects a portion too big for one meal', () => {
    const days = [
      {
        dayNumber: 1,
        meals: [
          meal('Roti with dal', 900, { ingredientList: [{ name: 'roti', grams: 500 }, { name: 'masoor dal, cooked', grams: 250 }, { name: 'ghee', grams: 60 }] }),
          meal('Chicken pulao', 900, { mealType: 'Lunch', ingredientList: [{ name: 'rice, cooked', grams: 400 }, { name: 'milk', grams: 550 }] }),
        ],
      },
    ];
    const errors = checkDietPlan(dietSpec, days, ['Breakfast', 'Lunch']).errors.join('\n');
    expect(errors).toMatch(/500 g of "roti" is too much for one meal \(at most 450 g\)/);
    expect(errors).toMatch(/60 g of "ghee" is too much .*at most 40 g/);
    expect(errors).not.toMatch(/rice|milk/);
  });
});

describe('session length limits', () => {
  it('rejects a day that is too long, in plain words', () => {
    const long = day([
      { exerciseId: 'e1', sets: 6, duration: '2 min' },
      { exerciseId: 'e2', sets: 6, duration: '2 min' },
      { exerciseId: 'e3', sets: 6, duration: '2 min' },
    ]);
    expect(checkExercisePlan(spec, long, exercises).errors.join()).toMatch(/is too long: about 45 min, it must be 8-14 min \(remove about/);
  });
});

describe('USDA query names', () => {
  it('keeps letters, digits, % and commas, and drops punctuation USDA rejects', () => {
    const { normalize } = jest.requireActual('../src/services/aiGenerator/usda');
    expect(normalize('Rolled Oats/Oatmeal')).toBe('rolled oats oatmeal');
    expect(normalize('rice, white,cooked, long-grain')).toBe('rice, white, cooked, long grain');
    expect(normalize('Greek yogurt (plain), 2% fat;')).toBe('greek yogurt plain, 2% fat');
    expect(normalize(' ,() ')).toBe('');
  });
});

describe('portion scaling to the calorie target', () => {
  const { scalePortionsToTarget } = jest.requireActual('../src/services/aiGenerator/validate');
  const plan = {
    name: 'P',
    days: [
      { dayNumber: 1, meals: [{ name: 'Oats', ingredients: [{ name: 'rolled oats', grams: 100 }, { name: 'olive oil', grams: 10 }] }] },
      { dayNumber: 2, meals: [{ name: 'Rice', ingredients: [{ name: 'rice', grams: 200 }] }] },
      { dayNumber: 3, meals: [{ name: 'Soup', ingredients: [{ name: 'broth', grams: 300 }] }] },
    ],
  };

  it('scales an off-target day by one factor and leaves close or wildly-off days alone', () => {
    // Day 1 is 3000 kcal for a 2400 target (factor 0.8); day 2 is within 5%; day 3 is 5x under.
    const { plan: out, adjusted } = scalePortionsToTarget(plan, new Map([[1, 3000], [2, 2450], [3, 480]]), 2400);
    expect(adjusted).toEqual([{ dayNumber: 1, fromKcal: 3000 }]);
    expect(out.days[0].meals[0].ingredients).toEqual([{ name: 'rolled oats', grams: 80 }, { name: 'olive oil', grams: 8 }]);
    expect(out.days[1]).toBe(plan.days[1]);
    expect(out.days[2]).toBe(plan.days[2]);
    expect(out.name).toBe('P');
  });

  it("leaves a day anywhere in the admin's range alone and brings others to its middle", () => {
    // Range 1600-2000: day 1 (2400) is above it, day 2 (1650) is inside although 8% off the middle.
    const { plan: out, adjusted } = scalePortionsToTarget(plan, new Map([[1, 2400], [2, 1650]]), 1800, { low: 1600, high: 2000 });
    expect(adjusted).toEqual([{ dayNumber: 1, fromKcal: 2400 }]);
    expect(out.days[0].meals[0].ingredients).toEqual([{ name: 'rolled oats', grams: 75 }, { name: 'olive oil', grams: 8 }]);
    expect(out.days[1]).toBe(plan.days[1]);
  });
});

describe('rules checked from exercise labels', () => {
  const label = (position: string, impact: string, equipment: string[] = []) => ({ position, impact, equipment });
  const labelled = new Map<string, any>([
    ['e1', { id: 'e1', name: 'Arm Circles', difficulty: 'beginner', tags: label('standing', 'low') }],
    ['e2', { id: 'e2', name: 'Push Up', difficulty: 'beginner', tags: label('floor', 'low') }],
    ['e3', { id: 'e3', name: 'Jump Squat', difficulty: 'beginner', tags: label('standing', 'high') }],
    ['e4', { id: 'e4', name: 'Dumbbell Row', difficulty: 'beginner', tags: label('standing', 'low', ['dumbbells']) }],
    ['e5', { id: 'e5', name: 'Mystery Move', difficulty: 'beginner', tags: null }],
  ]);
  const rows = (ids: string[]) => ids.map((exerciseId) => ({ exerciseId, sets: 3, duration: '1 min' }));
  const twoDays = (ids: string[]) => ({
    name: 'Starter',
    description: 'A simple plan',
    weeks: [{ weekNumber: 1, days: [{ dayOfWeek: 'Monday', exercises: rows(ids) }, { dayOfWeek: 'Wednesday', exercises: rows(ids) }] }],
  });
  const twoDaySpec = { ...spec, daysPerWeek: 2 };

  it('rejects floor, high-impact and equipment exercises when their rule is on, once per exercise', () => {
    const plan = twoDays(['e1', 'e2', 'e3', 'e4']);
    const { errors } = checkExercisePlan({ ...twoDaySpec, minutesPerSession: 15, noFloorExercises: true, lowImpactOnly: true, bodyweightOnly: true }, plan, labelled);
    expect(errors).toHaveLength(3);
    expect(errors.join('\n')).toMatch(/"Push Up" is done on the floor/);
    expect(errors.join('\n')).toMatch(/"Jump Squat" is high impact/);
    expect(errors.join('\n')).toMatch(/"Dumbbell Row" needs equipment \(dumbbells\)/);
  });

  it('allows the same exercises when no rule is on', () => {
    expect(checkExercisePlan({ ...twoDaySpec, minutesPerSession: 15 }, twoDays(['e1', 'e2', 'e3', 'e4']), labelled).errors).toEqual([]);
  });

  it('checks exercises with no labels by their name, and says so', () => {
    const { errors, warnings } = checkExercisePlan({ ...twoDaySpec, noFloorExercises: true }, twoDays(['e1', 'e5', 'e4']), labelled);
    expect(errors).toEqual([]);
    expect(warnings.join()).toMatch(/no labels yet, so the plan's rules were checked from their names only: Mystery Move/);
  });
});

describe('exercise safety (owner decisions, Nov 2026)', () => {
  const { durationForApp, exerciseSafetyProblems, guessTagsFromName, isWarmUp, repsCount } = jest.requireActual('../src/services/aiGenerator/validate');
  const known = new Map<string, any>([
    ['warm', { id: 'warm', name: 'Arm Circles', difficulty: 'beginner', purpose: 'warm up', met: 2.5 }],
    ['squat', { id: 'squat', name: 'Squat', difficulty: 'beginner', purpose: 'strength', met: 5 }],
    ['lunge', { id: 'lunge', name: 'Lunge', difficulty: 'beginner', purpose: 'strength', met: 4.5 }],
    ['burpee', { id: 'burpee', name: 'Burpee', difficulty: 'intermediate', purpose: 'cardio', met: 8 }],
    ['skaters', { id: 'skaters', name: 'Fast Skaters', difficulty: 'beginner', purpose: 'cardio', met: 8.5 }],
    ['pistol', { id: 'pistol', name: 'Pistol Squat', difficulty: 'advanced', purpose: 'strength', met: 6 }],
  ]);
  const row = (exerciseId: string, sets = 3, reps: string | null = null, duration = '45 sec') => ({ exerciseId, sets, reps, duration });
  const planOf = (days: { dayOfWeek: string; exercises: any[] }[]) => ({ name: 'Safe', description: 'A safe plan', weeks: [{ weekNumber: 1, days }] });
  const oneDay = (exercises: any[]) => planOf([{ dayOfWeek: 'Monday', exercises }]);
  const beginner = { level: 'beginner', focusArea: 'Full Body', weeks: 1, daysPerWeek: 1, minutesPerSession: 10 };
  const errorsOf = (s: any, plan: any) => checkExercisePlan(s, plan, known).errors.join('\n');

  it('passes a beginner day that starts with a warm-up and stays inside the limits', () => {
    expect(checkExercisePlan(beginner, oneDay([row('warm'), row('squat', 3, '10'), row('lunge', 3, '8-12 each side')]), known).errors).toEqual([]);
  });

  it('keeps a rest day in every week', () => {
    const everyDay = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((dayOfWeek) => ({ dayOfWeek, exercises: [row('warm'), row('squat'), row('lunge')] }));
    expect(errorsOf({ ...beginner, level: 'intermediate', daysPerWeek: 7 }, planOf(everyDay))).toMatch(/Week 1 has a workout every day. Keep at least one rest day a week./);
    // The day count is still checked too.
    expect(errorsOf({ ...beginner, daysPerWeek: 2 }, planOf(everyDay))).toMatch(/Week 1 must have 2 workout days \(has 7\)/);
  });

  it('starts every day with a warm-up or mobility exercise', () => {
    expect(errorsOf(beginner, oneDay([row('squat'), row('warm'), row('lunge')]))).toMatch(/Week 1 Monday: start the day with a warm-up or mobility exercise .*not "Squat"/);
    expect(isWarmUp({ name: 'Marching in Place' })).toBe(true);
    expect(isWarmUp({ name: 'Hip Circles' })).toBe(true);
    expect(isWarmUp({ name: 'Cat-Cow', purpose: 'mobility' })).toBe(true);
    expect(isWarmUp({ name: 'Slow Step Touch', met: 3 })).toBe(true);
    expect(isWarmUp({ name: 'Squat', purpose: 'strength', met: 5 })).toBe(false);
    expect(isWarmUp({ name: 'Squat' })).toBe(false);
  });

  it('keeps beginners to 4 sets and 20 reps, written as numbers', () => {
    expect(errorsOf(beginner, oneDay([row('warm'), row('squat', 5, '10', '30 sec'), row('lunge', 2)]))).toMatch(/"Squat" has 5 sets; a beginner plan uses at most 4/);
    expect(errorsOf(beginner, oneDay([row('warm'), row('squat', 3, '25'), row('lunge')]))).toMatch(/"Squat" has 25 reps; a beginner plan uses at most 20/);
    for (const reps of ['AMRAP', 'to failure', 'max', 'as many as you can']) {
      expect(errorsOf(beginner, oneDay([row('warm'), row('squat', 3, reps), row('lunge')]))).toMatch(/must be a number like "12" or "8-12" for beginners/);
    }
    // An intermediate plan may use 5 sets.
    expect(errorsOf({ ...beginner, level: 'intermediate' }, oneDay([row('warm'), row('squat', 5, '10', '30 sec'), row('lunge', 2)]))).not.toMatch(/sets/);
    expect(repsCount('12')).toBe(12);
    expect(repsCount('8-12')).toBe(12);
    expect(repsCount('10 each side')).toBe(10);
    expect(repsCount('8 to 10 per leg')).toBe(10);
    expect(repsCount('AMRAP')).toBeNull();
    expect(repsCount('until tired')).toBeNull();
  });

  it('refuses an advanced exercise in a beginner plan', () => {
    expect(errorsOf(beginner, oneDay([row('warm'), row('pistol'), row('lunge')]))).toMatch(/"Pistol Squat" is advanced, too hard for a beginner plan/);
  });

  it('allows at most one high-intensity exercise on a beginner day', () => {
    expect(errorsOf(beginner, oneDay([row('warm'), row('burpee', 2), row('lunge')]))).not.toMatch(/high-intensity/);
    expect(errorsOf(beginner, oneDay([row('warm'), row('burpee', 2), row('skaters', 2)]))).toMatch(
      /Week 1 Monday has 2 high-intensity exercises \(Burpee, Fast Skaters\); a beginner day has at most one/,
    );
    expect(errorsOf({ ...beginner, level: 'intermediate' }, oneDay([row('warm'), row('burpee', 2), row('skaters', 2)]))).not.toMatch(/high-intensity/);
  });

  it('lists only the safety problems for publishing', () => {
    const problems = exerciseSafetyProblems(beginner, oneDay([row('squat', 6, '30', '2 min'), row('lunge'), row('warm')]), known).join('\n');
    expect(problems).toMatch(/warm-up/);
    expect(problems).toMatch(/30 reps/);
    // Too long a session is not a safety problem.
    expect(problems).not.toMatch(/too long/);
  });

  it('guesses the labels of an unlabelled exercise from its name, so a rule is never skipped', () => {
    const unlabelled = new Map<string, any>([
      ['warm', { id: 'warm', name: 'Arm Circles', difficulty: 'beginner' }],
      ['plank', { id: 'plank', name: 'Forearm Plank', difficulty: 'beginner', tags: null }],
      ['jump', { id: 'jump', name: 'Tuck Jumps', difficulty: 'beginner', tags: null }],
      ['climber', { id: 'climber', name: 'Mountain Climber', difficulty: 'beginner', tags: null }],
      ['wall', { id: 'wall', name: 'Wall Push-Up', difficulty: 'beginner', tags: null }],
    ]);
    const plan = oneDay([row('warm'), row('plank'), row('jump'), row('climber'), row('wall')]);
    const errors = checkExercisePlan({ ...beginner, minutesPerSession: 15, noFloorExercises: true, lowImpactOnly: true }, plan, unlabelled).errors.join('\n');
    expect(errors).toMatch(/"Forearm Plank" is done on the floor/);
    expect(errors).toMatch(/"Mountain Climber" is done on the floor/);
    expect(errors).toMatch(/"Tuck Jumps" is high impact/);
    expect(errors).not.toMatch(/Wall Push-Up/);
    expect(guessTagsFromName('Glute Bridge')).toMatchObject({ position: 'floor', impact: 'low' });
    expect(guessTagsFromName('Lying Leg Raise').position).toBe('floor');
    expect(guessTagsFromName('Burpee').impact).toBe('high');
    expect(guessTagsFromName('Skipping').impact).toBe('high');
    expect(guessTagsFromName('Dumbbell Curl').equipment).toEqual(['dumbbell']);
    expect(guessTagsFromName('Shoulder Press')).toEqual({ position: 'standing', impact: 'low', equipment: [] });
  });

  it('saves several sets of minutes in seconds, as the app reads minutes as the whole exercise', () => {
    expect(durationForApp('1 min', 3)).toBe('60 sec');
    expect(durationForApp('1.5 minutes', 2)).toBe('90 sec');
    expect(durationForApp('2 min', 1)).toBe('2 min');
    expect(durationForApp('45 sec', 3)).toBe('45 sec');
    expect(durationForApp('12 reps', 3)).toBe('12 reps');
  });
});
