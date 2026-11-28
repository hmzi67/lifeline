/**
 * A day's meals in the order they are eaten. Meal types have only a name, and the database returns
 * a day's meals in no set order, so the app listed Dinner above Breakfast (2026-11-28). Workout
 * meals sit between the afternoon snack and dinner, as for an evening workout.
 */
const MEAL_TIMES: [RegExp, number][] = [
  [/breakfast/i, 0],
  [/morning|brunch/i, 1],
  [/lunch/i, 2],
  [/pre.?workout/i, 4],
  [/post.?workout/i, 5],
  [/dinner|supper/i, 6],
  // Checked after the rest, so "Mid-Morning Snack" stays a morning one.
  [/snack|tea/i, 3],
];

/** Where a meal type falls in the day; a name we don't know goes last. */
export const mealTimeRank = (mealTypeName: string | null | undefined) => {
  const name = mealTypeName ?? '';
  return MEAL_TIMES.find(([pattern]) => pattern.test(name))?.[1] ?? MEAL_TIMES.length;
};

type MealWithType = { id: string; mealType?: { name?: string | null } | null };

/** Meals in the order they are eaten; meals of the same type keep the order they were added. */
export const inMealTimeOrder = <M extends MealWithType>(meals: M[]): M[] =>
  [...meals].sort(
    (a, b) => mealTimeRank(a.mealType?.name) - mealTimeRank(b.mealType?.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

/** Each day's meals in the order they are eaten. */
export const withMealsInTimeOrder = <M extends MealWithType, D extends { dietPlanMeals: M[] }>(days: D[]): D[] =>
  days.map((day) => ({ ...day, dietPlanMeals: inMealTimeOrder(day.dietPlanMeals) }) as D);
