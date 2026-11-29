import { Allergen } from './allergens.js';
import { MAX_FACTOR, MIN_FACTOR } from './portionScale.js';

/** How a plan stands against the foods a user excludes; set only when they exclude something. */
export type ExclusionFit = {
  /** The user's excluded foods that some meal of this plan contains. */
  containsExcluded: Allergen[];
  /** The plan's meals have no ingredient list, so it may hold an excluded food we didn't find. */
  allergensNotChecked: boolean;
};

type PlanAllergens = { allergens?: string[] | null; allergensChecked?: boolean | null };

const hits = (plan: PlanAllergens, excluded: Allergen[]) => excluded.filter((allergen) => (plan.allergens ?? []).includes(allergen));

/**
 * The plans to list for someone who excludes these foods. Plans known to be free of them are
 * the list when there are any. When there are none (most home menus hold dairy and wheat), every
 * plan is listed with what it contains, clean ones first, rather than an empty Diet tab.
 */
export const forExclusions = <Plan extends PlanAllergens>(plans: Plan[], excluded: Allergen[]): Array<Plan & Partial<ExclusionFit>> => {
  if (!excluded.length) return plans;
  const free = plans.filter((plan) => plan.allergensChecked && !hits(plan, excluded).length);
  const labelled = (free.length ? free : plans).map((plan) => {
    const containsExcluded = hits(plan, excluded);
    return { ...plan, containsExcluded, allergensNotChecked: !plan.allergensChecked && !containsExcluded.length };
  });
  // Fewest of the excluded foods first; plans we couldn't check after those we could.
  return labelled.sort((a, b) => a.containsExcluded.length - b.containsExcluded.length || Number(a.allergensNotChecked) - Number(b.allergensNotChecked));
};

/** Which of a meal's allergens this user excludes (for the "Contains dairy" note on a meal). */
export const mealContainsExcluded = (mealAllergens: string[] | null | undefined, excluded: Allergen[]): Allergen[] =>
  excluded.filter((allergen) => (mealAllergens ?? []).includes(allergen));

type PlanText = { name?: string | null; description?: string | null; dietType?: string | null };

/** A plan written for people with diabetes (its diet type, or its name or description says so). */
export const isDiabetesPlan = (plan: PlanText): boolean => /diabet/i.test(`${plan.dietType ?? ''} ${plan.name ?? ''} ${plan.description ?? ''}`);

/** A plan a person with diabetes shouldn't be offered first: written to pack in calories. */
export const isHighCaloriePlan = (plan: PlanText): boolean => /high calories/i.test(plan.dietType ?? '');

/**
 * Diabetes plans first for a user with diabetes, and no "High Calories" plans while others remain.
 * The order is otherwise kept.
 */
export const forDiabetes = <Plan extends PlanText>(plans: Plan[]): Plan[] => {
  const suitable = plans.filter((plan) => !isHighCaloriePlan(plan));
  const list = suitable.length ? suitable : plans;
  return [...list.filter(isDiabetesPlan), ...list.filter((plan) => !isDiabetesPlan(plan))];
};

/** Portions within this band of the written ones still make sensible meals. */
const NEAR_LOW = 0.6;
const NEAR_HIGH = 1.67;
/** Far plans are left out only when this many closer ones remain. */
const ENOUGH_NEAR = 3;

export type CalorieFit = 'exact' | 'fitted' | 'far';

/** How far a plan's calories are from what the user needs (before the 0.5-2x clamp). */
export const calorieFit = (target: number | null | undefined, planCalories: number | null | undefined): CalorieFit => {
  if (!target || !planCalories) return 'exact';
  const ratio = target / planCalories;
  if (Math.abs(ratio - 1) < 0.03) return 'exact';
  return ratio < NEAR_LOW || ratio > NEAR_HIGH || ratio < MIN_FACTOR || ratio > MAX_FACTOR ? 'far' : 'fitted';
};

/**
 * Drops plans whose portions would have to change too much for this user, when enough closer
 * plans remain; otherwise keeps them (each carries its `fit`, so the app can say so).
 */
export const withoutFarPlans = <Plan extends { calories?: number | null }>(plans: Plan[], target: number | null | undefined): Array<Plan & { fit: CalorieFit }> => {
  const marked = plans.map((plan) => ({ ...plan, fit: calorieFit(target, plan.calories) }));
  const near = marked.filter((plan) => plan.fit !== 'far');
  return near.length >= ENOUGH_NEAR ? near : marked;
};
