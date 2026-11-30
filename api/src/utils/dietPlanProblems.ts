import { prisma } from '../config/database.js';

type Meal = {
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fats: number | null;
  name?: string | null;
  image?: string | null;
};
type Plan = {
  calories: number | null;
  caloriesMin: number | null;
  caloriesMax: number | null;
  dietPlanDays: { dayNumber: number; dietPlanMeals: Meal[] }[];
};

/**
 * One picture standing for this many different dishes is a placeholder, not a photo of the meal
 * (a seed gave every breakfast of a 30-day plan the same French toast photo).
 */
export const SHARED_PICTURE_DISHES = 3;

/** A dish as its name says, without the plan's day ("Day 4 Greek yogurt parfait" -> "greek yogurt parfait"). */
export const dishName = (name: string | null | undefined): string =>
  (name ?? '').trim().replace(/^day\s*\d+\s*[:.-]?\s*/i, '').replace(/\s+/g, ' ');

/** The same, for comparing names ("greek yogurt parfait"). */
export const dishKey = (name: string | null | undefined): string => dishName(name).toLowerCase();

/** Pictures used for SHARED_PICTURE_DISHES or more different dishes, with those dishes. */
export const sharedPictures = (meals: Pick<Meal, 'name' | 'image'>[]): { image: string; dishes: string[] }[] => {
  const dishesBy = new Map<string, Map<string, string>>();
  for (const meal of meals) {
    const image = meal.image?.trim();
    const key = dishKey(meal.name);
    if (!image || !key) continue;
    const dishes = dishesBy.get(image) ?? new Map<string, string>();
    if (!dishes.has(key)) dishes.set(key, dishName(meal.name));
    dishesBy.set(image, dishes);
  }
  return [...dishesBy].filter(([, dishes]) => dishes.size >= SHARED_PICTURE_DISHES).map(([image, dishes]) => ({ image, dishes: [...dishes.values()] }));
};

/** How far a day may be from the plan's calories (portions are rounded). */
const TOLERANCE = 0.05;

/** What is wrong with a plan's content, in words for an admin; empty when it adds up. */
export const problemsOf = (plan: Plan): string[] => {
  const days = plan.dietPlanDays.filter((day) => day.dietPlanMeals.length);
  if (!days.length) return [];
  const problems: string[] = [];
  const low = plan.caloriesMin ?? (plan.calories ? plan.calories * (1 - TOLERANCE) : null);
  const high = plan.caloriesMax ?? (plan.calories ? plan.calories * (1 + TOLERANCE) : null);
  if (low === null || high === null) {
    problems.push('The plan has no daily calories.');
  } else {
    const totals = days.map((day) => day.dietPlanMeals.reduce((sum, meal) => sum + (meal.calories ?? 0), 0));
    const off = totals.filter((total) => total < Math.floor(low) || total > Math.ceil(high));
    if (off.length) {
      const range = Math.min(...off) === Math.max(...off) ? `${off[0]}` : `${Math.min(...off)}-${Math.max(...off)}`;
      const stated = plan.caloriesMin && plan.caloriesMax ? `${plan.caloriesMin}-${plan.caloriesMax}` : `${plan.calories}`;
      problems.push(`The meals add up to ${range} kcal on ${off.length} of ${days.length} days, but the plan says ${stated}.`);
    }
  }
  const meals = days.flatMap((day) => day.dietPlanMeals);
  const without = meals.filter((meal) => meal.protein === null || meal.carbs === null || meal.fats === null).length;
  if (without) problems.push(`${without} of ${meals.length} meals have no protein, carbs or fat.`);
  for (const { dishes } of sharedPictures(meals)) {
    problems.push(`One picture is used for ${dishes.length} different dishes (${dishes.slice(0, 2).map((dish) => `"${dish}"`).join(', ')}…). Give each dish its own picture.`);
  }
  return problems;
};

const planFields = {
  id: true,
  name: true,
  calories: true,
  caloriesMin: true,
  caloriesMax: true,
  dietPlanDays: {
    select: {
      dayNumber: true,
      dietPlanMeals: { select: { calories: true, protein: true, carbs: true, fats: true, name: true, image: true } },
    },
  },
} as const;

type Reader = { dietPlan: { findMany: typeof prisma.dietPlan.findMany } };

/** Problems by plan id. */
export const dietPlanProblems = async (ids: string[], db: Reader = prisma): Promise<Map<string, string[]>> => {
  const plans = await db.dietPlan.findMany({ where: { id: { in: ids } }, select: planFields });
  return new Map(plans.map((plan) => [plan.id, problemsOf(plan)]));
};

/** The same, as one line per plan that has any. */
export const dietPlanProblemLines = async (ids: string[], db: Reader = prisma): Promise<string[]> => {
  const plans = await db.dietPlan.findMany({ where: { id: { in: ids } }, select: planFields });
  return plans.flatMap((plan) => problemsOf(plan).map((problem) => `"${plan.name}": ${problem}`));
};
