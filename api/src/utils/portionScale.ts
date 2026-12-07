import { Request } from 'express';
import { prisma } from '../config/database.js';
import { verifyAccessToken } from './accessToken.js';
import { getAdminRoleId } from './adminRole.js';
import { SafeTarget, safeTarget } from './safeTarget.js';

/**
 * A diet plan's menu is cooked for the plan's calories. Each user sees it with every portion
 * multiplied by a factor, so a day adds up to what that user needs (their personal target); each
 * menu day gets its own factor (utils/dayFit.ts), since a plan's days differ.
 * Factors stay within 0.5-2x, like the generator's own scaling: past that the menu itself is
 * the wrong one, and the plan list puts closer plans first.
 */
export const MIN_FACTOR = 0.5;
export const MAX_FACTOR = 2;

/** The factor for a plan of `planCalories` and a user who needs `target` a day (1 = as written). */
export const portionFactor = (target: number | null | undefined, planCalories: number | null | undefined): number => {
  if (!target || !planCalories || target <= 0 || planCalories <= 0) return 1;
  const factor = Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, target / planCalories));
  // Within 3% portions are rounded to the same thing anyway.
  return Math.abs(factor - 1) < 0.03 ? 1 : Math.round(factor * 100) / 100;
};

const roundGrams = (grams: number) => (grams >= 20 ? Math.round(grams / 5) * 5 : Math.max(1, Math.round(grams)));

/** "chicken breast: 255 g", "510 g", "200 ml" with each amount multiplied by `factor`. */
export const scaleAmounts = (text: string, factor: number): string =>
  factor === 1 ? text : text.replace(/(\d+(?:\.\d+)?)(\s*)(g|ml|kg|l)\b/gi, (_m, amount: string, space: string, unit: string) => `${roundGrams(Number(amount) * factor)}${space}${unit}`);

const hasAmounts = (text: string) => /\d\s*(g|ml|kg|l)\b/i.test(text);

/** A portion like "1 large plate" can't be scaled in place, so it says how much of it to eat (to the nearest 5%). */
export const scalePortionSize = (portion: string | null | undefined, factor: number): string | null | undefined => {
  if (!portion || factor === 1) return portion;
  if (hasAmounts(portion)) return scaleAmounts(portion, factor);
  return `about ${Math.round(factor * 20) * 5}% of ${portion}`;
};

export type ScalableMeal = {
  calories?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fats?: number | null;
  portionSize?: string | null;
  recipe?: string | null;
};

const times = (value: number | null | undefined, factor: number, digits = 0) => {
  if (value === null || value === undefined) return value;
  const scale = 10 ** digits;
  return Math.round(value * factor * scale) / scale;
};

/** A plan meal as this user should eat it. Leaves the meal alone when the factor is 1. */
export const scaleMeal = <Meal extends ScalableMeal>(meal: Meal, factor: number): Meal => {
  if (factor === 1) return meal;
  return {
    ...meal,
    calories: times(meal.calories, factor),
    protein: times(meal.protein, factor, 1),
    carbs: times(meal.carbs, factor, 1),
    fats: times(meal.fats, factor, 1),
    portionSize: scalePortionSize(meal.portionSize, factor),
    recipe: meal.recipe ? scaleAmounts(meal.recipe, factor) : meal.recipe,
  };
};

type ScalablePlan = { calories?: number | null; caloriesMin?: number | null; caloriesMax?: number | null };

/** Whether a plan of `planCalories` can be fitted to `target` without leaving the 0.5-2x range. */
export const fitsTarget = (target: number | null | undefined, planCalories: number | null | undefined): target is number =>
  !!target && !!planCalories && target > 0 && planCalories > 0 && target / planCalories >= MIN_FACTOR && target / planCalories <= MAX_FACTOR;

/**
 * A plan's calories for this user, keeping what it was written for in `baseCalories` and the
 * plan-level factor in `portionFactor` (the app shows both). Given the user's `target`, each day
 * of the menu is fitted to it on its own (utils/dayFit.ts), so the plan shows the target itself.
 */
export const scalePlan = <Plan extends ScalablePlan>(
  plan: Plan,
  factor: number,
  target?: number | null,
): Plan & { baseCalories: number | null; portionFactor: number } => {
  if (fitsTarget(target, plan.calories)) {
    const shown = Math.round(target);
    // Every day is fitted to the target, so the day-to-day range closes up on it.
    const onTarget = (value: number | null | undefined) => (value === null || value === undefined ? value : shown);
    return { ...plan, calories: shown, caloriesMin: onTarget(plan.caloriesMin), caloriesMax: onTarget(plan.caloriesMax), baseCalories: plan.calories ?? null, portionFactor: factor };
  }
  return {
    ...plan,
    calories: times(plan.calories, factor),
    caloriesMin: times(plan.caloriesMin, factor),
    caloriesMax: times(plan.caloriesMax, factor),
    baseCalories: plan.calories ?? null,
    portionFactor: factor,
  };
};

/** A plan with its days and meals, every portion multiplied by `factor`. */
export const scalePlanWithDays = <Meal extends ScalableMeal, Day extends { dietPlanMeals: Meal[] }, Plan extends ScalablePlan & { dietPlanDays: Day[] }>(
  plan: Plan,
  factor: number,
) => ({
  ...scalePlan(plan, factor),
  dietPlanDays: plan.dietPlanDays.map((day) => ({ ...day, dietPlanMeals: day.dietPlanMeals.map((meal) => scaleMeal(meal, factor)) })),
});

/** The questionnaire fields a target is worked out from; select these wherever one is computed. */
export const TARGET_ANSWERS = {
  goal: true,
  gender: true,
  dateOfBirth: true,
  height: true,
  heightUnit: true,
  weight: true,
  weightUnit: true,
  goalWeight: true,
  // Moves the target with the user's real weight trend (targetAdjustment.ts).
  calorieAdjustment: true,
  typicalDayType: true,
} as const;

/** A user's daily target with its pace and reasons, from their onboarding answers (null when unknown). */
export const userSafeTarget = async (userId: string): Promise<SafeTarget | null> =>
  safeTarget(await prisma.questionnaire.findFirst({ where: { userId }, select: TARGET_ANSWERS }));

/** Just the calories of that target. */
export const userCalorieTarget = async (userId: string): Promise<number | null> => (await userSafeTarget(userId))?.calories ?? null;

/**
 * The signed-in app user's daily target for a public read route, or null for guests and admins
 * (the admin panel edits plans as written, so it must never see scaled portions).
 */
export const viewerCalorieTarget = async (req: Request): Promise<number | null> => {
  const userId = await viewerUserId(req);
  return userId ? userCalorieTarget(userId) : null;
};

/** The signed-in app user reading a public route, or null for guests and admins. */
export const viewerUserId = async (req: Request): Promise<string | null> => {
  const header = req.headers?.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const decoded = verifyAccessToken(header.substring(7)) as { userId?: string; roleId?: string };
    if (!decoded.userId) return null;
    if (decoded.roleId && decoded.roleId === (await getAdminRoleId())) return null;
    return decoded.userId;
  } catch {
    return null;
  }
};
