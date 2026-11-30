import { prisma } from '../config/database.js';
import { MIN_FACTOR, ScalableMeal, portionFactor, scaleMeal, scalePlan } from './portionScale.js';
import { filledDays, localDayKey, menuDayFor, openPlanDay, planLengthDays } from './planDays.js';

/**
 * Plan meals as a user eats them, the same everywhere they are shown or logged.
 *
 * 1. Per-day fit: a plan's days differ (a 2600-2900 kcal plan can have a 2900 kcal day), so each
 *    menu day's meals are multiplied by target / that day's calories (0.5-2x, 1 within 3%), and
 *    every fitted day adds up to the user's target.
 * 2. Adaptive day: on the user's current plan day, once other food (scans, manual entries) has
 *    been logged, the plan meals not yet eaten shrink so the day still fits:
 *    available = limit - everything eaten; when those meals are more than that, they are
 *    multiplied by max(0.5, available / their calories). Never on a cheat day (its own ceiling).
 */

type KcalMeal = { id?: string; calories?: number | null };
type TypedMeal = KcalMeal & { mealType?: { name?: string | null } | null };

const sumKcal = (values: (number | null | undefined)[]) => values.reduce<number>((total, value) => total + (value || 0), 0);

/** What a day's meals add up to as written. */
export const dayCalories = (meals: KcalMeal[]): number => sumKcal(meals.map((meal) => meal.calories));

/** The factor that fits a day of `meals` to `target` (1 without a target). */
export const dayFactor = (target: number | null | undefined, meals: KcalMeal[]): number => portionFactor(target, dayCalories(meals));

/** What the user has eaten on one day. */
export type DayIntake = {
  /** Plan meals checked off that day, at the calories they were logged at. */
  mealLogs: { mealId: string | null; calories: number | null }[];
  /** Food logged outside the plan (scans, manual entries). */
  foodCalories: number;
  /** What those food logs were, when they share one meal type ("Snack"); null otherwise. */
  foodMealType?: string | null;
  cheatCalories: number;
  /** A cheat meal was logged: the day has its own ceiling and is never adapted. */
  cheatDay: boolean;
};

export type AdaptedDay = {
  /** The day's fit to the target (as in the plan list). */
  dayFactor: number;
  /** Extra factor on the plan meals not yet eaten (1: unchanged). */
  shrink: number;
  limit: number;
  eaten: number;
  /** limit - eaten; negative when over. */
  remainingCalories: number;
  dayNote: string | null;
  /** Calories each plan meal of the day was logged at. */
  logged: Map<string, number>;
};

const lower = (text: string | null | undefined) => (text ?? '').trim().toLowerCase();

/** "a lighter dinner", or "lighter meals" when the last meal left has no clear name. */
const lighterMeal = (meals: TypedMeal[]) => {
  const last = lower(meals[meals.length - 1]?.mealType?.name);
  return /^[a-z][a-z ]{1,20}$/.test(last) ? `a lighter ${last} keeps` : 'lighter meals keep';
};

/**
 * The day for a user whose target is `target` and whose limit today is `limit` (the target, or
 * the plan's calories without one). `meals` are the day's meals as written. `skipMealId` is the
 * meal being logged: it counts as not yet eaten, whatever an earlier log of it said.
 */
export const adaptDay = ({
  meals,
  target,
  limit,
  intake,
  skipMealId,
}: {
  meals: TypedMeal[];
  target: number | null | undefined;
  limit: number | null | undefined;
  intake: DayIntake | null;
  skipMealId?: string | null;
}): AdaptedDay => {
  const factor = dayFactor(target, meals);
  const ids = new Set(meals.map((meal) => meal.id).filter(Boolean) as string[]);
  const logs = (intake?.mealLogs ?? []).filter((log) => !skipMealId || log.mealId !== skipMealId);
  const logged = new Map<string, number>();
  for (const log of logs) if (log.mealId && ids.has(log.mealId) && log.calories !== null) logged.set(log.mealId, log.calories);

  const dayLimit = limit && limit > 0 ? Math.round(limit) : 0;
  const eaten = Math.round(sumKcal(logs.map((log) => log.calories)) + (intake?.foodCalories ?? 0) + (intake?.cheatCalories ?? 0));
  const base = { dayFactor: factor, shrink: 1, limit: dayLimit, eaten, remainingCalories: dayLimit - eaten, dayNote: null, logged };

  const left = meals.filter((meal) => !meal.id || !logged.has(meal.id));
  const leftKcal = sumKcal(left.map((meal) => Math.round((meal.calories || 0) * factor)));
  const available = dayLimit - eaten;
  if (!intake || intake.cheatDay || intake.foodCalories <= 0 || !dayLimit || !leftKcal || leftKcal <= available) return base;

  // Rounded down, so the smaller meals never add back up past the limit.
  const shrink = Math.max(MIN_FACTOR, Math.floor((Math.max(0, available) / leftKcal) * 100) / 100);
  const afterKcal = sumKcal(left.map((meal) => Math.round((meal.calories || 0) * factor * shrink)));
  const over = eaten + afterKcal - dayLimit;
  const food = intake.foodMealType ? `Your ${lower(intake.foodMealType)}` : 'The extra food you logged';
  const dayNote = over > 0
    ? `You've eaten ${eaten} of your ${dayLimit} kcal. Today's plan meals would take you about ${Math.max(10, Math.round(over / 10) * 10)} kcal over; ${lighterMeal(left)} you on track.`
    : `${food} used ${Math.round(intake.foodCalories)} kcal, so the rest of today's meals are smaller.`;
  return { ...base, shrink, dayNote };
};

/** The factor one meal of the day is eaten at (a logged meal: the portion it was logged at). */
export const mealFactor = (day: Pick<AdaptedDay, 'dayFactor' | 'shrink' | 'logged'>, meal: KcalMeal): number => {
  const logged = meal.id ? day.logged.get(meal.id) : undefined;
  if (logged !== undefined && meal.calories) return logged / meal.calories;
  return day.dayFactor * day.shrink;
};

/** A meal's calories as the user eats it: what is shown, and what logging it stores. */
export const mealKcal = (day: Pick<AdaptedDay, 'dayFactor' | 'shrink' | 'logged'>, meal: KcalMeal): number | null => {
  if (meal.calories === null || meal.calories === undefined) return null;
  const logged = meal.id ? day.logged.get(meal.id) : undefined;
  return logged !== undefined ? logged : Math.round(meal.calories * day.dayFactor * day.shrink);
};

/** One meal scaled as the user eats it, its calories exactly `mealKcal`. */
export const fitMeal = <Meal extends ScalableMeal & { id?: string }>(day: Pick<AdaptedDay, 'dayFactor' | 'shrink' | 'logged'>, meal: Meal): Meal => {
  const factor = mealFactor(day, meal);
  const scaled = scaleMeal(meal, Math.abs(factor - 1) < 1e-9 ? 1 : factor);
  const calories = mealKcal(day, meal);
  return scaled.calories === calories ? scaled : { ...scaled, calories };
};

/** A day's meals fitted to `target` (and adapted when `adapted` is that day's). */
export const fitDayMeals = <Meal extends ScalableMeal & { id?: string }>(meals: Meal[], target: number | null | undefined, adapted?: AdaptedDay | null): Meal[] => {
  const day = adapted ?? { dayFactor: dayFactor(target, meals), shrink: 1, logged: new Map<string, number>() };
  return meals.map((meal) => fitMeal(day, meal));
};

type PlanWithDays<Meal> = { calories?: number | null; caloriesMin?: number | null; caloriesMax?: number | null; dietPlanDays: { id?: string; dietPlanMeals: Meal[] }[] };

/**
 * A plan with its days as this user eats them: every day fitted to `target`, the day `adapted.dayId`
 * adapted to what was eaten. The plan shows the target (its own calories stay in baseCalories).
 */
export const fitPlanWithDays = <Meal extends ScalableMeal & { id?: string }, Plan extends PlanWithDays<Meal>>(
  plan: Plan,
  target: number | null | undefined,
  adapted?: { dayId: string; day: AdaptedDay } | null,
) => ({
  ...scalePlan(plan, portionFactor(target, plan.calories), target),
  dietPlanDays: plan.dietPlanDays.map((day) => ({
    ...day,
    dietPlanMeals: fitDayMeals(day.dietPlanMeals, target, adapted && day.id === adapted.dayId ? adapted.day : null),
  })),
});

// ---------------------------------------------------------------------------------------------
// Database side

/** Whether `dayKey` is the user's today (the date the app sends, today somewhere on Earth). */
export const isCurrentDate = (dayKey: string | null | undefined, now = new Date()): dayKey is string =>
  typeof dayKey === 'string' && localDayKey(dayKey, now) === dayKey;

/**
 * What the user ate on `dayKey`. Plan meal logs are only read when food was logged too (only
 * then can the day change), so most days cost two small queries.
 */
export const loadDayIntake = async (userId: string, dayKey: string, tzOffsetMinutes = 0): Promise<DayIntake> => {
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  const localStart = new Date(date.getTime() + tzOffsetMinutes * 60000);
  const [foodLogs, cheatMeals] = await Promise.all([
    prisma.foodLog.findMany({ where: { userId, date }, select: { calories: true, mealType: true } }),
    prisma.cheatDay.findMany({
      where: { userId, OR: [{ date }, { date: null, loggedAt: { gte: localStart, lt: new Date(localStart.getTime() + 86400000) } }] },
      select: { calories: true },
    }),
  ]);
  const foodCalories = sumKcal(foodLogs.map((log) => log.calories));
  const cheatDay = cheatMeals.length > 0;
  const mealLogs = foodCalories > 0 && !cheatDay ? await prisma.dietMealLog.findMany({ where: { userId, date }, select: { mealId: true, calories: true } }) : [];
  return { mealLogs, foodCalories, foodMealType: oneMealType(foodLogs), cheatCalories: sumKcal(cheatMeals.map((meal) => meal.calories)), cheatDay };
};

/** The meal type every food log shares ("Snack"), or null. */
export const oneMealType = (logs: { mealType?: string | null; calories?: number | null }[]): string | null => {
  const types = new Set(logs.filter((log) => (log.calories || 0) > 0).map((log) => (log.mealType ?? '').trim()));
  const [only] = [...types];
  return types.size === 1 && only ? only : null;
};

type OpenPlan = { dietId: string; currentDay: number; dayOpensOn: Date | null };

/**
 * The menu day (its id) the user is on at `dayKey` in their plan, from the plan's days (each with
 * its meals' ids, or all its meals) and length.
 */
export const openMenuDayId = (
  plan: OpenPlan,
  days: { id: string; dayNumber: number; dietPlanMeals?: unknown[] }[],
  duration: unknown,
  dayKey: string,
): string | null => {
  const planDay = openPlanDay(plan, dayKey, planLengthDays(duration, filledDays(days).length));
  return menuDayFor(days, planDay, duration)?.id ?? null;
};

/**
 * For a meal of menu day `dayId` of plan `dietId`: what the user ate today when that day is the
 * one they are on today (null otherwise: the day is only fitted, never adapted).
 */
export const currentDayIntake = async (
  userId: string,
  dietId: string,
  dayId: string,
  dayKey: string | null | undefined,
  activePlan?: OpenPlan | null,
): Promise<DayIntake | null> => {
  if (!isCurrentDate(dayKey)) return null;
  const plan = activePlan ?? (await prisma.userActiveDietPlan.findFirst({ where: { userId, endedAt: null }, orderBy: { startedAt: 'desc' }, select: { dietId: true, currentDay: true, dayOpensOn: true } }));
  if (!plan || plan.dietId !== dietId) return null;
  const diet = await prisma.dietPlan.findUnique({
    where: { id: dietId },
    select: { duration: true, dietPlanDays: { select: { id: true, dayNumber: true, dietPlanMeals: { select: { id: true } } } } },
  });
  if (!diet || openMenuDayId(plan, diet.dietPlanDays, diet.duration, dayKey) !== dayId) return null;
  return loadDayIntake(userId, dayKey);
};

/** The day's limit for adapting: the user's target, else the plan's calories. */
export const dayLimit = (target: number | null | undefined, planCalories: number | null | undefined): number => target || planCalories || 0;

