export {};

const mockPrisma: any = {
  questionnaire: { findFirst: jest.fn() },
  userActiveDietPlan: { findFirst: jest.fn() },
  dietPlan: { findUnique: jest.fn() },
  dietPlanDay: { findMany: jest.fn() },
  dietPlanMeal: { findUnique: jest.fn() },
  dietMealLog: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  foodLog: { findMany: jest.fn() },
  cheatDay: { findMany: jest.fn() },
  // No time zone saved: plan dates are UTC dates.
  appSetting: { findUnique: jest.fn(async () => null) },
};
jest.mock('../src/config/database.js', () => ({ prisma: mockPrisma }));

const jwt = require('jsonwebtoken') as typeof import('jsonwebtoken');
const { adaptDay, dayFactor, fitDayMeals, fitPlanWithDays, isCurrentDate, mealKcal, oneMealType } = require('../src/utils/dayFit') as typeof import('../src/utils/dayFit');
const { logMeal } = require('../src/controllers/dietMealLogController') as typeof import('../src/controllers/dietMealLogController');
const { getCaloriesIntake } = require('../src/controllers/progressController') as typeof import('../src/controllers/progressController');
const { getUserActiveDietPlan } = require('../src/controllers/userActiveDietPlanController') as typeof import('../src/controllers/userActiveDietPlanController');
const { getDietPlanMealById } = require('../src/controllers/dietPlanMealController') as typeof import('../src/controllers/dietPlanMealController');
const { userCalorieTarget } =require('../src/utils/portionScale') as typeof import('../src/utils/portionScale');

// A day written for 1800 kcal; the user needs 1440 (x0.8: 320 + 480 + 640).
const meals = [
  { id: 'b', name: 'Paratha', calories: 400, protein: 10, carbs: 50, fats: 15, portionSize: '200 g', recipe: null, image: null, mealType: { name: 'Breakfast' } },
  { id: 'l', name: 'Dal chawal', calories: 600, protein: 25, carbs: 80, fats: 15, portionSize: '450 g', recipe: null, image: null, mealType: { name: 'Lunch' } },
  { id: 'd', name: 'Chicken karahi', calories: 800, protein: 50, carbs: 40, fats: 40, portionSize: '1 plate', recipe: null, image: null, mealType: { name: 'Dinner' } },
];
const intake = (extra: object = {}) => ({ mealLogs: [], foodCalories: 0, foodMealType: null, cheatCalories: 0, cheatDay: false, ...extra });
const kcals = (day: ReturnType<typeof adaptDay>) => meals.map((meal) => mealKcal(day, meal));

describe('per-day fit', () => {
  it("fits each day with its own factor, so every day adds up to the user's target", () => {
    expect(dayFactor(1440, meals)).toBe(0.8);
    expect(fitDayMeals(meals, 1440).map((meal) => meal.calories)).toEqual([320, 480, 640]);
    // A lighter day of the same plan gets a bigger factor (1440 / 1500).
    expect(dayFactor(1440, [{ calories: 700 }, { calories: 800 }])).toBe(0.96);
    expect(fitDayMeals(meals, null)).toEqual(meals);
  });

  it('keeps the 0.5-2x range and leaves a day within 3% alone', () => {
    expect(dayFactor(1200, [{ calories: 3000 }])).toBe(0.5);
    expect(dayFactor(4000, [{ calories: 1500 }])).toBe(2);
    expect(dayFactor(1440, [{ calories: 1470 }])).toBe(1);
    expect(dayFactor(1440, [])).toBe(1);
  });

  it("shows the plan at the user's target, keeping what it was written for", () => {
    const plan = fitPlanWithDays({ calories: 1750, caloriesMin: 1700, caloriesMax: 1800, dietPlanDays: [{ id: 'day1', dietPlanMeals: meals }] }, 1440);
    expect(plan).toMatchObject({ calories: 1440, caloriesMin: 1440, caloriesMax: 1440, baseCalories: 1750, portionFactor: 0.82 });
    expect(plan.dietPlanDays[0].dietPlanMeals.map((meal) => meal.calories)).toEqual([320, 480, 640]);
  });
});

describe('adaptive day', () => {
  it('shrinks the meals left when other food ate into the day', () => {
    // A 300 kcal snack: 1140 left for 1440 of plan meals, so x0.79 on top of the day's fit.
    const day = adaptDay({ meals, target: 1440, limit: 1440, intake: intake({ foodCalories: 300, foodMealType: 'Snack' }) });
    expect(day.shrink).toBe(0.79);
    expect(kcals(day)).toEqual([253, 379, 506]);
    expect(300 + 253 + 379 + 506).toBeLessThanOrEqual(1440);
    expect(day.dayNote).toBe("Your snack used 300 kcal, so the rest of today's meals are smaller.");
    expect(day.remainingCalories).toBe(1140);
  });

  it('keeps meals already eaten at what they were logged at, and the rest steady', () => {
    const day = adaptDay({ meals, target: 1440, limit: 1440, intake: intake({ foodCalories: 300, mealLogs: [{ mealId: 'l', calories: 379 }] }) });
    expect(kcals(day)).toEqual([253, 379, 506]);
    expect(day.dayNote).toBe("The extra food you logged used 300 kcal, so the rest of today's meals are smaller.");
  });

  it('stops at half portions and says how far over the day would go', () => {
    const day = adaptDay({ meals, target: 1440, limit: 1440, intake: intake({ foodCalories: 1200 }) });
    expect(day.shrink).toBe(0.5);
    expect(kcals(day)).toEqual([160, 240, 320]);
    expect(day.dayNote).toBe("You've eaten 1200 of your 1440 kcal. Today's plan meals would take you about 480 kcal over; a lighter dinner keeps you on track.");
  });

  it('leaves a day alone that still fits, has no other food, or is a cheat day', () => {
    // A one-meal day (x2 at most: 1200 kcal) and a 200 kcal snack still fit.
    expect(adaptDay({ meals: [meals[1]], target: 1440, limit: 1440, intake: intake({ foodCalories: 200 }) }).shrink).toBe(1);
    expect(adaptDay({ meals, target: 1440, limit: 1440, intake: intake() }).shrink).toBe(1);
    const cheat = adaptDay({ meals, target: 1440, limit: 1440, intake: intake({ foodCalories: 900, cheatCalories: 800, cheatDay: true }) });
    expect(cheat.shrink).toBe(1);
    expect(cheat.dayNote).toBeNull();
    expect(kcals(cheat)).toEqual([320, 480, 640]);
    expect(adaptDay({ meals, target: 1440, limit: 1440, intake: null }).shrink).toBe(1);
  });

  it('counts the meal being logged as not eaten yet', () => {
    const day = adaptDay({ meals, target: 1440, limit: 1440, intake: intake({ foodCalories: 300, mealLogs: [{ mealId: 'l', calories: 480 }] }), skipMealId: 'l' });
    expect(mealKcal(day, meals[1])).toBe(379);
  });

  it('knows the user\'s today and one meal type', () => {
    expect(isCurrentDate('2026-11-30', new Date('2026-11-30T09:00:00Z'))).toBe(true);
    expect(isCurrentDate('2026-11-20', new Date('2026-11-30T09:00:00Z'))).toBe(false);
    expect(oneMealType([{ mealType: 'Snack', calories: 100 }, { mealType: 'Snack', calories: 200 }])).toBe('Snack');
    expect(oneMealType([{ mealType: 'Snack', calories: 100 }, { mealType: null, calories: 200 }])).toBeNull();
  });
});

describe('what is shown is what is logged', () => {
  const token = jwt.sign({ userId: 'u' }, process.env.JWT_SECRET!);
  const response = () => {
    const res: any = { body: null };
    res.status = jest.fn(() => res);
    res.json = jest.fn((body: any) => { res.body = body; return res; });
    return res;
  };
  const diet = { id: 'd', name: 'Desi', calories: 1750, duration: '7', dietPlanDays: [{ id: 'day1', dayNumber: 1, dietPlanMeals: meals }] };
  const activePlan = { id: 'p', userId: 'u', dietId: 'd', currentDay: 1, dayOpensOn: null, startedAt: new Date('2026-11-30'), pausedAt: null, endedAt: null, diet };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date('2026-11-30T09:00:00Z'));
    // A 30-year-old woman, 165 cm, 67.2 kg, office job, losing weight: 1440 kcal a day.
    mockPrisma.questionnaire.findFirst.mockResolvedValue({
      goal: 'Lose weight', gender: 'female', dateOfBirth: new Date('1996-10-30'), height: 165, heightUnit: '165cm', weight: 67.2, weightUnit: '67kg', typicalDayType: 'At Office',
    });
    mockPrisma.userActiveDietPlan.findFirst.mockResolvedValue(activePlan);
    mockPrisma.dietPlan.findUnique.mockResolvedValue({ calories: 1750, duration: '7', dietPlanDays: [{ id: 'day1', dayNumber: 1, dietPlanMeals: meals.map(({ id }) => ({ id })) }] });
    mockPrisma.dietMealLog.findMany.mockResolvedValue([]);
    mockPrisma.dietMealLog.findFirst.mockResolvedValue(null);
    mockPrisma.dietMealLog.create.mockImplementation(async ({ data }: any) => data);
    mockPrisma.foodLog.findMany.mockResolvedValue([{ calories: 300, protein: null, carbs: null, fat: null, date: new Date('2026-11-30'), mealType: 'Snack' }]);
    mockPrisma.cheatDay.findMany.mockResolvedValue([]);
  });
  afterEach(() => jest.useRealTimers());

  const calorieIntake = async () => {
    const res = response();
    await getCaloriesIntake({ headers: { authorization: `Bearer ${token}` }, query: { date: '2026-11-30' } } as any, res);
    return res.body.data;
  };
  const activePlanMeals = async () => {
    const res = response();
    await getUserActiveDietPlan({ params: { userId: 'u' }, query: { date: '2026-11-30' } } as any, res);
    return res.body.data;
  };
  const logged = async (mealId: string) => {
    mockPrisma.dietPlanMeal.findUnique.mockResolvedValue({ ...meals.find((meal) => meal.id === mealId), day: { id: 'day1', dietId: 'd', dietPlanMeals: meals } });
    const res = response();
    await logMeal({ user: { id: 'u' }, body: { activePlanId: 'p', mealId, date: '2026-11-30', calories: 9999 } } as any, res);
    return mockPrisma.dietMealLog.create.mock.calls.at(-1)[0].data.calories;
  };

  it('adapts Today\'s Plan, the plan screen and the logged meal alike', async () => {
    expect(await userCalorieTarget('u')).toBe(1440);
    const intakeData = await calorieIntake();
    expect(intakeData.mealBreakdown.map((meal: any) => [meal.mealId, meal.calories])).toEqual([['b', 253], ['l', 379], ['d', 506]]);
    expect(intakeData).toMatchObject({ calorieLimit: 1440, remainingCalories: 1140, planCalorieTarget: 1440, dayNote: "Your snack used 300 kcal, so the rest of today's meals are smaller." });

    const plan = await activePlanMeals();
    expect(plan.diet.calories).toBe(1440);
    expect(plan.diet.dietPlanDays[0].dietPlanMeals.map((meal: any) => meal.calories)).toEqual([253, 379, 506]);
    expect(plan.dayNote).toBe(intakeData.dayNote);

    // The meal screen, asked with the date, shows the same; without it, the day's fit only.
    const mealById = async (query: object) => {
      mockPrisma.dietPlanMeal.findUnique.mockResolvedValue({ ...meals[1], day: { id: 'day1', dietId: 'd', diet: { calories: 1750 }, dietPlanMeals: meals } });
      const res = response();
      await getDietPlanMealById({ params: { id: 'l' }, query, headers: { authorization: `Bearer ${token}` } } as any, res);
      return res.body.data;
    };
    const lunch = await mealById({ date: '2026-11-30' });
    expect(lunch.calories).toBe(379);
    expect(lunch.day.dietPlanMeals).toBeUndefined();
    expect(lunch.day.diet).toMatchObject({ calories: 1440, baseCalories: 1750 });
    expect((await mealById({})).calories).toBe(480);

    expect(await logged('l')).toBe(379);
    // Once lunch is logged the others stay as they were shown.
    mockPrisma.dietMealLog.findMany.mockResolvedValue([{ mealId: 'l', calories: 379, date: new Date('2026-11-30'), meal: { calories: 600, protein: 25, carbs: 80, fats: 15 } }]);
    expect((await calorieIntake()).mealBreakdown.map((meal: any) => meal.calories)).toEqual([253, 379, 506]);
    expect(await logged('d')).toBe(506);
  });

  it('only fits the day without other food, and leaves a cheat day alone', async () => {
    mockPrisma.foodLog.findMany.mockResolvedValue([]);
    expect((await calorieIntake()).mealBreakdown.map((meal: any) => meal.calories)).toEqual([320, 480, 640]);
    expect(await logged('l')).toBe(480);

    mockPrisma.foodLog.findMany.mockResolvedValue([{ calories: 300, protein: null, carbs: null, fat: null, date: new Date('2026-11-30'), mealType: 'Snack' }]);
    mockPrisma.cheatDay.findMany.mockResolvedValue([{ calories: 900, protein: null, carbs: null, fat: null, date: new Date('2026-11-30'), loggedAt: null }]);
    const cheat = await calorieIntake();
    expect(cheat.mealBreakdown.map((meal: any) => meal.calories)).toEqual([320, 480, 640]);
    expect(cheat.dayNote).toBeNull();
    expect(await logged('l')).toBe(480);
  });
});
