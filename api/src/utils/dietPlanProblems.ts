import { prisma } from '../config/database.js';

type Meal = { calories: number | null; protein: number | null; carbs: number | null; fats: number | null };
type Plan = {
  calories: number | null;
  caloriesMin: number | null;
  caloriesMax: number | null;
  dietPlanDays: { dayNumber: number; dietPlanMeals: Meal[] }[];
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
      dietPlanMeals: { select: { calories: true, protein: true, carbs: true, fats: true } },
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
