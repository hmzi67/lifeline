/**
 * Fills in an ingredient list (name + grams) and numbered cooking steps for plan meals that have
 * no ingredient list: the hand-made plans ("30 Day ..." and "Weight Loss Plan - ...") only say
 * "1 bowl" and one sentence, so the app's "Ingredients Quantity" showed just the portion and
 * "How to Cook?" a single line. (AI-made plans already get both from the plan generator.)
 *
 * The model lists each dish's ingredients for one serving of a reference meal (calories and
 * macros as saved) and the steps to make it. Its grams are then checked with USDA values and
 * scaled until the list has the reference meal's calories (lists USDA can't check keep the
 * model's grams and are named in the output). Every meal of that dish then gets those grams scaled
 * to its own calories. The steps name no amounts, so they fit every portion. The recipe becomes
 * "Ingredients:\n- name: N g ...\n\nInstructions:\n1. ...\n2. ..." (what the app reads and what
 * portion scaling multiplies), and `ingredients`/`allergens` are filled in too. A dish whose steps
 * came back unusable keeps its old sentence as the instructions. Calories and macros are left as
 * they are. Dishes repeated on several days or plans are asked once.
 *
 *   npx tsx src/database/estimateMealIngredients.ts            # dry run: prints the estimates
 *   npx tsx src/database/estimateMealIngredients.ts --apply    # writes them
 *   ... --plan "30 Day Lean"                                    # only plans whose name contains this
 *   (in the production image: node dist/database/estimateMealIngredients.js [--apply])
 */
import '../config/index.js';
import { prisma } from '../config/database.js';
import { mealAllergens, planAllergens } from '../utils/allergens.js';
import { aiSettings, chat, isOpenAiConfigured } from '../services/aiGenerator/openai.js';
import { nutritionFor, setNutritionStore } from '../services/aiGenerator/usda.js';
import { databaseNutritionStore } from '../services/aiGenerator/nutritionCache.js';
import { dishKey } from './estimateMissingMacros.js';

export type Ingredient = { name: string; grams: number };

const MAX_INGREDIENTS = 10;

/** Same rounding as portion scaling: 5 g steps from 20 g up, whole grams below. */
const roundGrams = (grams: number) => (grams >= 20 ? Math.round(grams / 5) * 5 : Math.max(1, Math.round(grams)));

/** A usable list from the model's reply: 1-10 named items of 1-1000 g each; null otherwise. */
export const cleanIngredients = (raw: unknown): Ingredient[] | null => {
  if (!Array.isArray(raw)) return null;
  const items = raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { name, grams } = item as Record<string, unknown>;
    const label = typeof name === 'string' ? name.replace(/[:\n\r]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase() : '';
    const amount = Number(grams);
    if (!label || label.length > 60 || !Number.isFinite(amount) || amount < 1 || amount > 1000) return [];
    return [{ name: label, grams: roundGrams(amount) }];
  });
  return items.length ? items.slice(0, MAX_INGREDIENTS) : null;
};

const MIN_STEPS = 2;
const MAX_STEPS = 8;

/**
 * Usable steps from the model's reply: 2-8 sentences, with numbering and line breaks taken out;
 * null otherwise (the meal then keeps its old sentence).
 */
export const cleanSteps = (raw: unknown): string[] | null => {
  if (!Array.isArray(raw)) return null;
  const steps = raw.flatMap((step) => {
    if (typeof step !== 'string') return [];
    const text = step
      .replace(/[\r\n]+/g, ' ')
      // "1.", "2)", "Step 3:" (not a number that starts the sentence, like "10 minutes before ...").
      .replace(/^\s*(?:step\s*\d+\s*[.):-]?|\d+\s*[.):])\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length < 3 || text.length > 240) return [];
    return [/[.!?]$/.test(text) ? text : `${text}.`];
  });
  return steps.length >= MIN_STEPS ? steps.slice(0, MAX_STEPS) : null;
};

/** The list for a meal `factor` times the reference serving. */
export const scaleIngredients = (items: Ingredient[], factor: number): Ingredient[] =>
  items.map((item) => ({ name: item.name, grams: roundGrams(item.grams * factor) }));

/**
 * The recipe text: the ingredient block, then the numbered steps, or the old instructions when
 * there are no steps.
 */
export const recipeWithIngredients = (
  items: Ingredient[],
  recipe: string | null | undefined,
  steps?: string[] | null,
): string => {
  const instructions = steps?.length
    ? steps.map((step, index) => `${index + 1}. ${step}`).join('\n')
    : (recipe ?? '').replace(/\r\n/g, '\n').replace(/^Instructions:\n/, '').trim();
  const block = `Ingredients:\n${items.map((item) => `- ${item.name}: ${item.grams} g`).join('\n')}`;
  return instructions ? `${block}\n\nInstructions:\n${instructions}` : block;
};

export type Dish = {
  key: string;
  name: string;
  mealType: string;
  plan: string;
  portion: string;
  notes: string;
  calories: number;
  protein: number | null;
  carbs: number | null;
  fats: number | null;
};

// With its steps each dish's reply is about 250 tokens; 12 a call stays well under the output limit.
const BATCH = 12;

/** `skip`: the list is too far off to save; the dish keeps its old text until a later run. */
export type DishCard = { ingredients: Ingredient[]; steps: string[] | null; check?: string; skip?: boolean };

// A list more than 3x off the meal's calories is the wrong food, not the wrong amounts.
const MAX_FIT = 3;

/**
 * The model's grams are often well off its own calorie target, so each list is checked with
 * USDA values (the plan generator's lookup) and every amount scaled by the same factor until the
 * list has the meal's calories. Null when the list can't be checked or is too far off to trust.
 */
export const fitToCalories = (
  items: Ingredient[],
  listKcal: number,
  targetKcal: number,
): { items: Ingredient[]; factor: number } | null => {
  if (!(listKcal > 0) || !(targetKcal > 0)) return null;
  const factor = targetKcal / listKcal;
  if (factor > MAX_FIT || factor < 1 / MAX_FIT) return null;
  return { items: scaleIngredients(items, factor), factor };
};

/**
 * The card with grams fitted to the reference meal's calories, and a line saying what was done.
 * A list USDA puts at more than 3x off the meal is not saved: either the model or the lookup has
 * the wrong food, and neither the model's grams nor scaled ones can be trusted.
 */
export const checkCard = async (card: DishCard, targetKcal: number): Promise<DishCard> => {
  try {
    const { missing, totals } = await nutritionFor(card.ingredients);
    if (missing.length) return { ...card, check: `not checked: USDA doesn't know ${missing.join(', ')}` };
    const fitted = fitToCalories(card.ingredients, totals.kcal, targetKcal);
    if (!fitted) return { ...card, skip: true, check: `skipped: list has ${totals.kcal} kcal, too far from ${targetKcal}` };
    return {
      ...card,
      ingredients: fitted.items,
      check: `USDA: list had ${totals.kcal} kcal, grams x${fitted.factor.toFixed(2)} to fit ${targetKcal} kcal`,
    };
  } catch (error) {
    return { ...card, check: `not checked: ${error instanceof Error ? error.message : 'lookup failed'}` };
  }
};

export const estimateBatch = async (dishes: Dish[]): Promise<{ lists: Map<string, DishCard>; costUsd: number }> => {
  const list = dishes.map((dish, index) => ({
    id: index,
    dish: dish.name.replace(/^Day \d+\s+/i, ''),
    meal: dish.mealType,
    plan: dish.plan,
    portion: dish.portion,
    notes: dish.notes.slice(0, 200),
    kcal: dish.calories,
    protein_g: dish.protein,
    carbs_g: dish.carbs,
    fat_g: dish.fats,
  }));
  const result = await chat(
    {
      model: aiSettings().agentModel,
      json: true,
      maxOutputTokens: 8000,
      messages: [
        {
          role: 'system',
          content:
            'You are a dietitian writing recipe cards. For each dish, list the ingredients of ONE serving with the weight of each in grams, ' +
            'so that the serving matches the given kcal and macros (within about 10%) and fits the dish name, the meal, the plan, the portion and the notes. ' +
            'Use 2-8 everyday ingredients, weighed as they are eaten (cooked rice, cooked chicken; oil and dressings included). ' +
            'Name each ingredient in plain lowercase words, most specific first, e.g. "greek yogurt, plain, low fat", "almonds", "olive oil". ' +
            'Before replying, add up each list with typical nutrition per 100 g (e.g. cooked rice 130 kcal, pita 275, cheddar 400, olive oil 880) ' +
            'and adjust the grams until the total is within 10% of kcal. ' +
            'Then write the steps to make it at home: 4-6 steps in order, one or two sentences each, that someone who has never made the dish can follow: ' +
            'washing, peeling and cutting (with the size of the pieces), the pan or dish to use, heat level, cooking times, how to tell it is done, ' +
            'and how to assemble and serve. A dish with no cooking still gets its preparation and assembly steps. ' +
            'Use every listed ingredient and nothing that is not listed (salt, pepper, herbs, spices and water may be added). ' +
            'Do not put weights or amounts in the steps (the ingredient list has them and is resized for each user), and do not number them. ' +
            'The notes are a generic one-line template written for many dishes and are often wrong (e.g. "serve with light dressing" on yogurt or eggs): ' +
            'keep only the parts that suit the dish, and never add a dressing, sauce or side that does not belong with it. ' +
            'Reply with JSON only: {"items":[{"id":0,"ingredients":[{"name":"greek yogurt, plain, low fat","grams":170}],' +
            '"steps":["Spoon the yogurt into a bowl.","Top with the nuts and serve."]}]}, one item per dish, same ids.',
        },
        { role: 'user', content: JSON.stringify(list) },
      ],
    },
    AbortSignal.timeout(180_000),
  );
  const lists = new Map<string, DishCard>();
  try {
    const items = (JSON.parse(result.message.content ?? '{}') as { items?: Array<Record<string, unknown>> }).items ?? [];
    for (const item of items) {
      const dish = dishes[Number(item.id)];
      const ingredients = cleanIngredients(item.ingredients);
      if (dish && ingredients) lists.set(dish.key, { ingredients, steps: cleanSteps(item.steps) });
    }
  } catch {
    // An unreadable reply leaves this batch's dishes for the next run.
  }
  return { lists, costUsd: result.costUsd };
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  const planIndex = process.argv.indexOf('--plan');
  const planFilter = planIndex > 0 ? process.argv[planIndex + 1] : undefined;
  if (!isOpenAiConfigured()) throw new Error('OPENAI_API_KEY is not set.');
  // USDA lookups kept in the database, as the server does, so foods already looked up cost nothing.
  setNutritionStore(databaseNutritionStore);

  const meals = await prisma.dietPlanMeal.findMany({
    where: {
      calories: { gt: 0 },
      NOT: { recipe: { startsWith: 'Ingredients:' } },
      ...(planFilter ? { day: { diet: { name: { contains: planFilter } } } } : {}),
    },
    select: {
      id: true,
      name: true,
      calories: true,
      protein: true,
      carbs: true,
      fats: true,
      portionSize: true,
      recipe: true,
      mealType: { select: { name: true } },
      day: { select: { diet: { select: { id: true, name: true } } } },
    },
  });
  // The first meal of each dish is its reference serving.
  const dishes = new Map<string, Dish>();
  for (const meal of meals) {
    const key = dishKey(meal.name, meal.mealType.name);
    if (!dishes.has(key) && meal.calories) {
      dishes.set(key, {
        key,
        name: meal.name,
        mealType: meal.mealType.name,
        plan: meal.day.diet.name ?? '',
        portion: meal.portionSize ?? '',
        notes: meal.recipe ?? '',
        calories: meal.calories,
        protein: meal.protein,
        carbs: meal.carbs,
        fats: meal.fats,
      });
    }
  }
  console.log(`${meals.length} meals without an ingredient list, ${dishes.size} different dishes.`);

  const all = [...dishes.values()];
  const lists = new Map<string, DishCard>();
  let costUsd = 0;
  for (let start = 0; start < all.length; start += BATCH) {
    const batch = await estimateBatch(all.slice(start, start + BATCH));
    batch.lists.forEach((items, key) => lists.set(key, items));
    costUsd += batch.costUsd;
    console.log(`  estimated ${Math.min(start + BATCH, all.length)}/${all.length} dishes`);
  }

  // Grams fitted to each reference meal's calories with USDA values.
  const unchecked: string[] = [];
  const skipped: string[] = [];
  for (const dish of all) {
    const card = lists.get(dish.key);
    if (!card) continue;
    const checked = await checkCard(card, dish.calories);
    if (checked.skip) {
      lists.delete(dish.key);
      skipped.push(`${dish.name}: ${checked.check}`);
      continue;
    }
    lists.set(dish.key, checked);
    if (checked.check?.startsWith('not checked')) unchecked.push(`${dish.name}: ${checked.check}`);
  }
  console.log(`  checked ${all.length - unchecked.length - skipped.length}/${all.length} dishes with USDA values`);

  const updates = meals.flatMap((meal) => {
    const key = dishKey(meal.name, meal.mealType.name);
    const reference = dishes.get(key);
    const card = lists.get(key);
    if (!reference || !card || !meal.calories) return [];
    const ingredients = scaleIngredients(card.ingredients, meal.calories / reference.calories);
    const recipe = recipeWithIngredients(ingredients, meal.recipe, card.steps);
    const { allergens } = mealAllergens({ name: meal.name, recipe, ingredients });
    return [
      {
        id: meal.id,
        planId: meal.day.diet.id,
        key,
        name: meal.name,
        kcal: meal.calories,
        ingredients,
        recipe,
        allergens,
        hasSteps: !!card.steps,
        check: card.check,
      },
    ];
  });
  // Whole recipe cards to read before saving: one meal from each of 10 dishes spread over the run.
  const firstOfDish = updates.filter((row, index) => updates.findIndex((other) => other.key === row.key) === index);
  const every = Math.max(1, Math.floor(firstOfDish.length / 10));
  for (const row of firstOfDish.filter((_, index) => index % every === 0).slice(0, 10)) {
    console.log(`\n--- ${row.name} (${row.kcal} kcal) [${row.check ?? 'not checked'}]\n${row.recipe}`);
  }
  if (unchecked.length) console.log(`\nNot checked with USDA (model's grams kept):\n  ${unchecked.join('\n  ')}`);
  if (skipped.length) console.log(`\nSkipped, nothing saved (they keep their old text):\n  ${skipped.join('\n  ')}`);
  const withSteps = updates.filter((row) => row.hasSteps).length;
  console.log(
    `\n${updates.length} of ${meals.length} meals got a list, ${withSteps} with new steps ` +
      `(the rest keep their old sentence); model cost about $${costUsd.toFixed(3)}.`,
  );

  if (!apply) {
    console.log('Dry run: nothing written. Run again with --apply to save.');
    return;
  }
  await prisma.$transaction(
    updates.map((row) =>
      prisma.dietPlanMeal.update({ where: { id: row.id }, data: { recipe: row.recipe, ingredients: row.ingredients, allergens: row.allergens } }),
    ),
  );
  // Each changed plan's allergen summary, now that its meals' ingredients are known.
  for (const planId of new Set(updates.map((row) => row.planId))) {
    const planMeals = await prisma.dietPlanMeal.findMany({
      where: { day: { dietId: planId } },
      select: { name: true, recipe: true, ingredients: true },
    });
    await prisma.dietPlan.update({ where: { id: planId }, data: planAllergens(planMeals) });
  }
  console.log(`Saved ingredient lists for ${updates.length} meals.`);
};

// Run only when called as a script (the tests import the helpers).
if (/estimateMealIngredients\.(ts|js)$/.test(process.argv[1]?.replace(/\\/g, '/') ?? '')) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
