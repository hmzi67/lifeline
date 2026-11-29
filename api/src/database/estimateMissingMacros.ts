/**
 * Fills in protein/carbs/fat for plan meals that have calories but no macros at all (the three
 * hand-made "30 Day" plans had none, so Home's ring stayed grey for their users).
 *
 * The model only estimates each dish's split of calories (protein/carbs/fat %); code turns that
 * into grams from the meal's own calories (protein and carbs 4 kcal/g, fat 9), so the grams always
 * add back up to the meal's calories. Dishes repeated on several days or plans are asked once.
 *
 *   npx tsx src/database/estimateMissingMacros.ts            # dry run: prints the estimates
 *   npx tsx src/database/estimateMissingMacros.ts --apply    # writes them
 *   ... --plan "30 Day Lean"                                  # only plans whose name contains this
 */
import '../config/index.js';
import { prisma } from '../config/database.js';
import { aiSettings, chat, isOpenAiConfigured } from '../services/aiGenerator/openai.js';

export type Split = { protein: number; carbs: number; fat: number };

/** Usual bounds for a single dish's share of calories, so one odd answer can't produce nonsense. */
const BOUNDS: Record<keyof Split, [number, number]> = { protein: [5, 60], carbs: [0, 85], fat: [5, 70] };

/** A split as whole percentages that add up to 100, within the usual bounds; null when unusable. */
export const cleanSplit = (raw: unknown): Split | null => {
  if (!raw || typeof raw !== 'object') return null;
  const values = raw as Record<string, unknown>;
  const split = { protein: Number(values.protein), carbs: Number(values.carbs), fat: Number(values.fat) };
  if (!Object.values(split).every((value) => Number.isFinite(value) && value >= 0)) return null;
  for (let pass = 0; pass < 3; pass++) {
    const total = split.protein + split.carbs + split.fat;
    if (total <= 0) return null;
    for (const key of Object.keys(split) as (keyof Split)[]) {
      const [low, high] = BOUNDS[key];
      split[key] = Math.min(high, Math.max(low, (split[key] / total) * 100));
    }
  }
  const protein = Math.round(split.protein);
  const fat = Math.round(split.fat);
  return { protein, fat, carbs: 100 - protein - fat };
};

/** Grams of each macro in a meal of `kcal` with this split (one decimal, like the admin shows). */
export const gramsFromSplit = (kcal: number, split: Split) => ({
  protein: Math.round(((kcal * split.protein) / 100 / 4) * 10) / 10,
  carbs: Math.round(((kcal * split.carbs) / 100 / 4) * 10) / 10,
  fats: Math.round(((kcal * split.fat) / 100 / 9) * 10) / 10,
});

/** The dish without its "Day 12 " prefix, so repeats across days and plans are asked once. */
export const dishKey = (name: string, mealType: string) => `${mealType}|${name.replace(/^Day \d+\s+/i, '').trim().toLowerCase()}`;

type Dish = { key: string; name: string; mealType: string; recipe: string; plan: string };

const BATCH = 40;

const estimateBatch = async (dishes: Dish[]): Promise<{ splits: Map<string, Split>; costUsd: number }> => {
  const list = dishes.map((dish, index) => ({ id: index, dish: dish.name.replace(/^Day \d+\s+/i, ''), meal: dish.mealType, plan: dish.plan, notes: dish.recipe.slice(0, 200) }));
  const result = await chat(
    {
      model: aiSettings().agentModel,
      json: true,
      maxOutputTokens: 4000,
      messages: [
        {
          role: 'system',
          content:
            'You are a dietitian. For each dish, estimate what share of its calories comes from protein, carbohydrate and fat for a typical home-made portion, using the dish name, the meal, the plan it belongs to and the notes. ' +
            'Reply with JSON only: {"items":[{"id":0,"protein":25,"carbs":50,"fat":25}]}. Whole-number percentages that add up to 100, one item per dish, same ids.',
        },
        { role: 'user', content: JSON.stringify(list) },
      ],
    },
    AbortSignal.timeout(120_000),
  );
  const splits = new Map<string, Split>();
  try {
    const items = (JSON.parse(result.message.content ?? '{}') as { items?: Array<Record<string, unknown>> }).items ?? [];
    for (const item of items) {
      const dish = dishes[Number(item.id)];
      const split = cleanSplit(item);
      if (dish && split) splits.set(dish.key, split);
    }
  } catch {
    // An unreadable reply leaves this batch's dishes for the next run.
  }
  return { splits, costUsd: result.costUsd };
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  const planIndex = process.argv.indexOf('--plan');
  const planFilter = planIndex > 0 ? process.argv[planIndex + 1] : undefined;
  if (!isOpenAiConfigured()) throw new Error('OPENAI_API_KEY is not set.');

  const meals = await prisma.dietPlanMeal.findMany({
    where: {
      protein: null,
      carbs: null,
      fats: null,
      calories: { gt: 0 },
      ...(planFilter ? { day: { diet: { name: { contains: planFilter } } } } : {}),
    },
    select: { id: true, name: true, calories: true, recipe: true, mealType: { select: { name: true } }, day: { select: { diet: { select: { name: true } } } } },
  });
  const dishes = new Map<string, Dish>();
  for (const meal of meals) {
    const key = dishKey(meal.name, meal.mealType.name);
    if (!dishes.has(key)) dishes.set(key, { key, name: meal.name, mealType: meal.mealType.name, recipe: meal.recipe ?? '', plan: meal.day.diet.name ?? '' });
  }
  console.log(`${meals.length} meals without macros, ${dishes.size} different dishes.`);

  const all = [...dishes.values()];
  const splits = new Map<string, Split>();
  let costUsd = 0;
  for (let start = 0; start < all.length; start += BATCH) {
    const batch = await estimateBatch(all.slice(start, start + BATCH));
    batch.splits.forEach((split, key) => splits.set(key, split));
    costUsd += batch.costUsd;
    console.log(`  estimated ${Math.min(start + BATCH, all.length)}/${all.length} dishes`);
  }

  const updates = meals.flatMap((meal) => {
    const split = splits.get(dishKey(meal.name, meal.mealType.name));
    return split && meal.calories ? [{ id: meal.id, name: meal.name, kcal: meal.calories, split, grams: gramsFromSplit(meal.calories, split) }] : [];
  });
  for (const row of updates.slice(0, 15)) {
    console.log(`  ${row.name} (${row.kcal} kcal): P ${row.split.protein}% C ${row.split.carbs}% F ${row.split.fat}% -> ${row.grams.protein} g / ${row.grams.carbs} g / ${row.grams.fats} g`);
  }
  console.log(`${updates.length} of ${meals.length} meals estimated; model cost about $${costUsd.toFixed(3)}.`);

  if (!apply) {
    console.log('Dry run: nothing written. Run again with --apply to save.');
    return;
  }
  await prisma.$transaction(updates.map((row) => prisma.dietPlanMeal.update({ where: { id: row.id }, data: row.grams })));
  console.log(`Saved macros for ${updates.length} meals.`);
};

// Run only when called as a script (the tests import the helpers).
if (process.argv[1]?.replace(/\\/g, '/').endsWith('estimateMissingMacros.ts')) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
