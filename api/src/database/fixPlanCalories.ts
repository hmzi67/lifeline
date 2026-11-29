/**
 * Makes a diet plan's stated calories match what its days add up to. Every user's portions are
 * the plan's portions x (their daily calories / the plan's calories), so a plan that says 1750
 * while its days are 1850 kcal overfeeds everyone by 6%.
 *
 * Only plans whose days are outside what they state are touched (the same rule the admin's plan
 * check uses). The meals themselves are not changed.
 *
 *   npx tsx src/database/fixPlanCalories.ts            # dry run: prints what would change
 *   npx tsx src/database/fixPlanCalories.ts --apply    # writes it
 */
import '../config/index.js';
import { prisma } from '../config/database.js';
import { problemsOf } from '../utils/dietPlanProblems.js';

type Meal = { calories: number | null; protein: number | null; carbs: number | null; fats: number | null };
export type PlanToFix = {
  calories: number | null;
  caloriesMin: number | null;
  caloriesMax: number | null;
  dietPlanDays: { dayNumber: number; dietPlanMeals: Meal[] }[];
};
export type CalorieFix = { calories: number; caloriesMin: number | null; caloriesMax: number | null };

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const mismatch = (plan: PlanToFix) => problemsOf(plan).some((problem) => /daily calories|add up/.test(problem));

/**
 * The calories a plan should state, or null when it already matches its days. The middle day
 * (rounded to 10) becomes the plan's calories; a range is kept only when the days still vary by
 * more than the usual 5% around it.
 */
export const calorieFix = (plan: PlanToFix): CalorieFix | null => {
  const totals = plan.dietPlanDays
    .filter((day) => day.dietPlanMeals.length)
    .map((day) => day.dietPlanMeals.reduce((sum, meal) => sum + (meal.calories ?? 0), 0))
    .filter((total) => total > 0);
  if (!totals.length || !mismatch(plan)) return null;
  const calories = Math.round(median(totals) / 10) * 10;
  const simple = { calories, caloriesMin: null, caloriesMax: null };
  if (!mismatch({ ...plan, ...simple })) return simple;
  return { calories, caloriesMin: Math.min(...totals), caloriesMax: Math.max(...totals) };
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  const plans = await prisma.dietPlan.findMany({
    select: {
      id: true,
      name: true,
      status: true,
      calories: true,
      caloriesMin: true,
      caloriesMax: true,
      dietPlanDays: { select: { dayNumber: true, dietPlanMeals: { select: { calories: true, protein: true, carbs: true, fats: true } } } },
    },
  });
  const fixes = plans.flatMap((plan) => {
    const fix = calorieFix(plan);
    return fix ? [{ plan, fix }] : [];
  });
  const said = (plan: { calories: number | null; caloriesMin: number | null; caloriesMax: number | null }) =>
    plan.caloriesMin && plan.caloriesMax ? `${plan.calories} (${plan.caloriesMin}-${plan.caloriesMax})` : `${plan.calories}`;
  for (const { plan, fix } of fixes) console.log(`  ${plan.name} [${plan.status}]: says ${said(plan)} -> ${said(fix)}`);
  console.log(`${fixes.length} of ${plans.length} plans don't match their days.`);

  if (!apply) {
    console.log('Dry run: nothing written. Run again with --apply to save.');
    return;
  }
  await prisma.$transaction(fixes.map(({ plan, fix }) => prisma.dietPlan.update({ where: { id: plan.id }, data: fix })));
  console.log(`Updated ${fixes.length} plans.`);
};

// Run only when called as a script (the tests import the helper).
if (process.argv[1]?.replace(/\\/g, '/').endsWith('fixPlanCalories.ts')) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
