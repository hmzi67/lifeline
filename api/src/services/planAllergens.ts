import { Prisma } from '@prisma/client';
import { prisma } from '../config/database.js';
import { Allergen, mealAllergens, planAllergens, userExclusions } from '../utils/allergens.js';
import { mealContainsExcluded } from '../utils/planFit.js';

/** The foods (Dairy, Gluten, Eggs, Fish) this user said they exclude. */
export const userExcludedFoods = async (userId: string | null): Promise<Allergen[]> => {
  if (!userId) return [];
  const answers = await prisma.questionnaire.findFirst({ where: { userId }, select: { allergenFood: true } });
  return userExclusions(answers?.allergenFood);
};

/** A meal with the excluded foods it holds for this user, when they exclude any. */
export const withExcludedNote = <Meal extends { allergens?: string[] | null }>(meal: Meal, excluded: Allergen[]): Meal =>
  excluded.length ? { ...meal, containsExcluded: mealContainsExcluded(meal.allergens, excluded) } : meal;

/**
 * Re-reads a plan's meals after one was added, edited, made again or removed, so the plan's
 * allergens (and each meal's) match what the meals now say. An edited recipe replaces the saved
 * ingredient list: the list is read from the recipe text again.
 */
export const refreshPlanAllergens = async (dietId: string): Promise<void> => {
  const meals = await prisma.dietPlanMeal.findMany({ where: { day: { dietId } }, select: { id: true, name: true, recipe: true } });
  await prisma.$transaction([
    ...meals.map((meal) => {
      const read = mealAllergens(meal);
      return prisma.dietPlanMeal.update({ where: { id: meal.id }, data: { allergens: read.allergens, ingredients: read.ingredients ?? Prisma.DbNull } });
    }),
    prisma.dietPlan.update({ where: { id: dietId }, data: planAllergens(meals) }),
  ]);
};
