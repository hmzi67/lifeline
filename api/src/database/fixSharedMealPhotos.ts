/**
 * Gives meals their own picture where a plan used one placeholder photo for many different
 * dishes. fullAppSeed.ts gave every meal of its three "30 Day" plans the picture of its meal
 * type, so every breakfast (a yogurt parfait, an omelette, oats...) showed the same French toast.
 *
 * A placeholder is a picture used for SHARED_PICTURE_DISHES or more different dishes (the admin's
 * plan check reports the same). Each of those dishes gets a picture the way the plan generator
 * finds one: a stock photo whose tags really name the dish (Pixabay), else, with --ai, a generated
 * one (about AI_IMAGE_COST_USD each). The same dish gets the same picture in every plan. A dish
 * with no picture found keeps its old one and is listed.
 *
 *   npx tsx src/database/fixSharedMealPhotos.ts               # dry run: what would change, no searches
 *   npx tsx src/database/fixSharedMealPhotos.ts --apply       # stock photos only
 *   npx tsx src/database/fixSharedMealPhotos.ts --apply --ai  # stock, else a generated picture
 *   ... --only="Greek yogurt parfait"                         # just that dish
 */
import '../config/index.js';
import { prisma } from '../config/database.js';
import { pictureFor } from '../services/aiGenerator/media.js';
import { mealStockSubject } from '../services/aiGenerator/stockSearch.js';
import { dishKey, dishName, sharedPictures } from '../utils/dietPlanProblems.js';

/** Pixabay allows 100 searches a minute; a dish can take three. */
const PAUSE_MS = 2000;
const PICTURE_TIMEOUT_MS = 90_000;

/**
 * What a dish's photo should show: its name without the plan's labels for when it is eaten
 * ("pre-workout oat pilaf" -> "oat pilaf", "turkey meatballs lunch bowl" -> "turkey meatballs bowl").
 */
export const photoSubject = (dish: string): string =>
  dish
    .replace(/\bpre[\s-]?workout\b|\bpost[\s-]?workout\b|\brecovery\b|\b(breakfast|lunch|dinner|snack)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim() || dish;

const main = async () => {
  const apply = process.argv.includes('--apply');
  const ai = process.argv.includes('--ai');
  const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length);

  const plans = await prisma.dietPlan.findMany({
    select: {
      id: true,
      name: true,
      status: true,
      dietPlanDays: { select: { dietPlanMeals: { select: { id: true, name: true, image: true } } } },
    },
  });

  // Meals to fix, grouped by dish across all plans (the same dish gets one picture).
  const byDish = new Map<string, { dish: string; mealIds: string[] }>();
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
      const entry = byDish.get(key) ?? { dish: dishName(meal.name), mealIds: [] };
      entry.mealIds.push(meal.id);
      byDish.set(key, entry);
    }
  }
  const mealCount = [...byDish.values()].reduce((sum, entry) => sum + entry.mealIds.length, 0);
  const imageCost = Number(process.env.AI_IMAGE_COST_USD ?? 0.02);
  console.log(`${mealCount} meals, ${byDish.size} different dishes need their own picture.`);
  console.log(`With --ai, generated pictures would cost at most about $${(byDish.size * imageCost).toFixed(2)} (stock photos are free).`);

  if (!apply) {
    console.log('Dry run: nothing searched or written. Run again with --apply (and --ai to generate the ones stock lacks).');
    return;
  }
  if (!process.env.PIXABAY_API_KEY && !ai) throw new Error('PIXABAY_API_KEY is not set, so no stock photo can be found. Set it or add --ai.');

  let stock = 0;
  let generated = 0;
  let costUsd = 0;
  const missing: string[] = [];
  for (const { dish, mealIds } of byDish.values()) {
    const subject = photoSubject(dish);
    let url: string | null = null;
    try {
      const picture = await pictureFor(
        ai ? 'stock_or_ai' : 'stock',
        {
          prompt: `Realistic overhead food photo of the home-cooked dish "${subject}", one healthy serving on a plain plate or bowl, natural light. Only this dish and its usual sides. No text.`,
          stock: mealStockSubject(subject),
        },
        AbortSignal.timeout(PICTURE_TIMEOUT_MS),
      );
      url = picture.url;
      costUsd += picture.costUsd;
      if (url) picture.costUsd > 0 ? generated++ : stock++;
    } catch (error) {
      console.log(`  ${dish}: ${error instanceof Error ? error.message : error}`);
    }
    if (url) {
      await prisma.dietPlanMeal.updateMany({ where: { id: { in: mealIds } }, data: { image: url } });
      console.log(`  ${dish} (${mealIds.length} meals): ${url}`);
    } else {
      missing.push(dish);
    }
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  console.log(`Saved: ${stock} stock photos, ${generated} generated pictures ($${costUsd.toFixed(3)}).`);
  if (missing.length) console.log(`No picture found for ${missing.length} dishes (they keep the old one): ${missing.join(', ')}`);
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
