/**
 * Gives meals their own picture where a plan used one placeholder photo for many different
 * dishes. fullAppSeed.ts gave every meal of its three "30 Day" plans the picture of its meal
 * type, so every breakfast (a yogurt parfait, an omelette, oats...) showed the same French toast.
 *
 * A placeholder is a picture used for SHARED_PICTURE_DISHES or more different dishes (the admin's
 * plan check reports the same). Each of those dishes gets a picture generated the way the plan
 * generator makes one (picturePrompts.ts: one person's home serving of exactly that dish, about
 * AI_IMAGE_COST_USD each). The same dish gets the same picture in every plan. A dish whose
 * picture fails keeps its old one and is listed.
 *
 *   npx tsx src/database/fixSharedMealPhotos.ts                    # dry run: what would change, no cost
 *   npx tsx src/database/fixSharedMealPhotos.ts --apply            # generates and saves the pictures
 *   ... --only="Greek yogurt parfait"                              # just that dish
 */
import '../config/index.js';
import { prisma } from '../config/database.js';
import { pictureFor } from '../services/aiGenerator/media.js';
import { ingredientsFromRecipe, MealIngredient, mealPicture } from '../services/aiGenerator/picturePrompts.js';
import { dishKey, dishName, sharedPictures } from '../utils/dietPlanProblems.js';

const PICTURE_TIMEOUT_MS = 90_000;

/**
 * What a dish's picture should show: its name without the plan's labels for when it is eaten
 * ("pre-workout oat pilaf" -> "oat pilaf", "turkey meatballs lunch bowl" -> "turkey meatballs bowl").
 */
export const photoSubject = (dish: string): string =>
  dish
    .replace(/\bpre[\s-]?workout\b|\bpost[\s-]?workout\b|\brecovery\b|\b(breakfast|lunch|dinner|snack)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim() || dish;

/** A meal's ingredients with grams: its saved list, else the "- food: 120 g" lines of its recipe. */
const ingredientsOf = (meal: { ingredients: unknown; recipe: string | null }): MealIngredient[] => {
  const saved = Array.isArray(meal.ingredients)
    ? (meal.ingredients as { name?: unknown; grams?: unknown }[]).flatMap((item) =>
        typeof item?.name === 'string' && typeof item?.grams === 'number' ? [{ name: item.name, grams: item.grams }] : [],
      )
    : [];
  return saved.length ? saved : ingredientsFromRecipe(meal.recipe);
};

type Dish = { dish: string; mealIds: string[]; ingredients: MealIngredient[]; portionSize: string | null; recipe: string | null };

const main = async () => {
  const apply = process.argv.includes('--apply');
  const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length);

  const plans = await prisma.dietPlan.findMany({
    select: {
      id: true,
      name: true,
      status: true,
      dietPlanDays: {
        select: { dietPlanMeals: { select: { id: true, name: true, image: true, recipe: true, ingredients: true, portionSize: true } } },
      },
    },
  });

  // Meals to fix, grouped by dish across all plans (the same dish gets one picture).
  const byDish = new Map<string, Dish>();
  for (const plan of plans) {
    const meals = plan.dietPlanDays.flatMap((day) => day.dietPlanMeals);
    const shared = sharedPictures(meals);
    if (!shared.length) continue;
    const placeholders = new Set(shared.map((entry) => entry.image));
    const affected = meals.filter((meal) => meal.image && placeholders.has(meal.image.trim()));
    console.log(`  ${plan.name} [${plan.status}]: ${affected.length} of ${meals.length} meals share ${placeholders.size} placeholder picture(s)`);
    for (const meal of affected) {
      const key = dishKey(meal.name);
      if (!key || (only && key !== dishKey(only))) continue;
      const entry = byDish.get(key) ?? { dish: dishName(meal.name), mealIds: [], ingredients: ingredientsOf(meal), portionSize: meal.portionSize, recipe: meal.recipe };
      entry.mealIds.push(meal.id);
      byDish.set(key, entry);
    }
  }
  const mealCount = [...byDish.values()].reduce((sum, entry) => sum + entry.mealIds.length, 0);
  const imageCost = Number(process.env.AI_IMAGE_COST_USD ?? 0.02);
  console.log(`${mealCount} meals, ${byDish.size} different dishes need their own picture.`);
  console.log(`Generating them would cost about $${(byDish.size * imageCost).toFixed(2)}.`);

  if (!apply) {
    console.log('Dry run: nothing generated or written. Run again with --apply to make and save them.');
    return;
  }

  let generated = 0;
  let costUsd = 0;
  const missing: string[] = [];
  for (const { dish, mealIds, ingredients, portionSize, recipe } of byDish.values()) {
    let url: string | null = null;
    try {
      const picture = await pictureFor(
        'ai_generated',
        mealPicture({ name: photoSubject(dish), ingredients, portionSize, recipe }),
        AbortSignal.timeout(PICTURE_TIMEOUT_MS),
      );
      url = picture.url;
      costUsd += picture.costUsd;
    } catch (error) {
      console.log(`  ${dish}: ${error instanceof Error ? error.message : error}`);
    }
    if (url) {
      generated++;
      await prisma.dietPlanMeal.updateMany({ where: { id: { in: mealIds } }, data: { image: url } });
      console.log(`  ${dish} (${mealIds.length} meals): ${url}`);
    } else {
      missing.push(dish);
    }
  }
  console.log(`Saved ${generated} generated pictures ($${costUsd.toFixed(3)}).`);
  if (missing.length) console.log(`No picture made for ${missing.length} dishes (they keep the old one; run again to retry): ${missing.join(', ')}`);
};

// Run only when called as a script (the tests import the helper).
if (process.argv[1]?.replace(/\\/g, '/').endsWith('fixSharedMealPhotos.ts')) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
