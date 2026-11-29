/**
 * Fills in, for plans saved before meals kept their ingredients: each meal's ingredient list
 * (read from "- name: 120 g" recipe lines) and the excluded foods it holds (Dairy, Gluten, Eggs,
 * Fish), and each plan's allergens. Plans whose meals have no ingredient list (the hand-made
 * ones) are searched by meal name and recipe text and stay "not checked".
 *
 *   npx tsx src/database/backfillMealIngredients.ts            # dry run: prints what it found
 *   npx tsx src/database/backfillMealIngredients.ts --apply    # writes it
 */
import '../config/index.js';
import { prisma } from '../config/database.js';
import { mealAllergens, planAllergens } from '../utils/allergens.js';

const main = async () => {
  const apply = process.argv.includes('--apply');
  const plans = await prisma.dietPlan.findMany({
    select: {
      id: true,
      name: true,
      status: true,
      dietPlanDays: { select: { dietPlanMeals: { select: { id: true, name: true, recipe: true, ingredients: true } } } },
    },
  });
  let meals = 0;
  for (const plan of plans) {
    const planMeals = plan.dietPlanDays.flatMap((day) => day.dietPlanMeals);
    const summary = planAllergens(planMeals);
    console.log(`  ${plan.name} [${plan.status}]: ${summary.allergens.join(', ') || 'none found'}${summary.allergensChecked ? '' : ' (not checked: meals have no ingredient list)'}`);
    meals += planMeals.length;
    if (!apply) continue;
    await prisma.$transaction([
      ...planMeals.map((meal) => {
        const read = mealAllergens(meal);
        return prisma.dietPlanMeal.update({ where: { id: meal.id }, data: { allergens: read.allergens, ...(read.ingredients ? { ingredients: read.ingredients } : {}) } });
      }),
      prisma.dietPlan.update({ where: { id: plan.id }, data: summary }),
    ]);
  }
  console.log(`${plans.length} plans, ${meals} meals.`);
  console.log(apply ? 'Saved.' : 'Dry run: nothing written. Run again with --apply to save.');
};

if (process.argv[1]?.replace(/\\/g, '/').endsWith('backfillMealIngredients.ts')) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
