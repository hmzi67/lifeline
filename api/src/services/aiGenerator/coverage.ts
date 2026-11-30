/**
 * Plan coverage for the AI Generator page: for each diet goal and gender, how many app users have
 * a published diet plan close to their own daily calories, and which calorie levels new plans
 * should be written at to help the rest.
 *
 * Users see a plan with every portion multiplied by (their target / the plan's calories). Within
 * 0.6-1.67x the meals still look normal (the app hides plans further off when 3 closer ones
 * exist), so a user is "covered" by such a plan; within 0.85-1.18x the portions hardly change, so
 * they are "well covered".
 */
import { prisma } from '../../config/database.js';
import { getAdminRoleId } from '../../utils/adminRole.js';
import { dailyCalorieTarget } from '../../utils/calorieTarget.js';
import { FILLED_DIET_PLANS } from '../../utils/contentStatus.js';
import { GOAL_NAME_WORDS, userGoalKey } from '../../utils/planGoals.js';
import { planSuitsGender, userGenderKey } from '../../utils/planGender.js';
import { DIET_GOALS } from './constants.js';

export const COVERED = { low: 0.6, high: 1.67 } as const;
export const WELL_COVERED = { low: 0.85, high: 1.18 } as const;
/** At most this many calorie levels are suggested per goal and gender. */
export const MAX_LEVELS = 6;
/** Plans are written at 1200-4500 kcal a day (the batch form's limits). */
const LOWEST = 1200;
const HIGHEST = 4500;
const STEP = 100;

export const COVERAGE_GENDERS = ['female', 'male'] as const;
export type CoverageGender = (typeof COVERAGE_GENDERS)[number];

export type CoverageUser = { goal: string; gender: CoverageGender; target: number };
export type CoveragePlan = { goal: string | null; gender: string | null; calories: number | null; name?: string | null };
export type CalorieLevel = { calories: number; users: number };
export type CoverageRow = {
  goal: string;
  gender: CoverageGender;
  users: number;
  /** Published plans this group can be shown. */
  plans: number;
  covered: number;
  wellCovered: number;
  coveredPercent: number;
  wellCoveredPercent: number;
  /** Calorie levels new plans should be written at, lowest first, with how many users each helps. */
  levels: CalorieLevel[];
};

const within = (ratio: number, band: { low: number; high: number }) => ratio >= band.low && ratio <= band.high;

/**
 * Whether the app lists this plan for this user, as getAllDietPlans does: a plan with a goal for
 * users of that goal (or of a goal its name states, "Weight Loss Plan - Fasting"), a plan without
 * one for everyone, and only plans for everyone or the user's gender.
 */
export const planSuitsUser = (plan: CoveragePlan, user: Pick<CoverageUser, 'goal' | 'gender'>) => {
  if (!planSuitsGender(plan.gender, user.gender)) return false;
  if (!plan.goal) return true;
  if (plan.goal === user.goal) return true;
  const name = String(plan.name ?? '').toLowerCase();
  return (GOAL_NAME_WORDS[user.goal] ?? []).some((word) => name.includes(word));
};

/** How close the best plan comes for this target: 'well', 'covered' or 'none'. */
export const fitFor = (target: number, plans: CoveragePlan[]): 'well' | 'covered' | 'none' => {
  let best: 'well' | 'covered' | 'none' = 'none';
  for (const plan of plans) {
    if (!plan.calories || plan.calories <= 0) continue;
    const ratio = target / plan.calories;
    if (within(ratio, WELL_COVERED)) return 'well';
    if (within(ratio, COVERED)) best = 'covered';
  }
  return best;
};

/** Whether a plan at `level` kcal would fit this target closely. */
const helps = (level: number, target: number) => within(target / level, WELL_COVERED);

/**
 * The fewest calorie levels (rounded to 100 kcal, at most `max`) that bring these targets close:
 * each round picks the level that fits the most targets not yet helped (ties: the one nearest
 * them), until every target is helped or `max` levels are picked. Lowest level first.
 */
export const calorieLevelsFor = (targets: number[], max = MAX_LEVELS): CalorieLevel[] => {
  let left = targets.filter((t) => Number.isFinite(t) && t > 0);
  const levels: CalorieLevel[] = [];
  while (left.length && levels.length < max) {
    const from = Math.max(LOWEST, Math.floor(Math.min(...left) / WELL_COVERED.high / STEP) * STEP);
    const to = Math.min(HIGHEST, Math.ceil(Math.max(...left) / WELL_COVERED.low / STEP) * STEP);
    let best: { calories: number; helped: number[]; distance: number } | null = null;
    for (let level = from; level <= to; level += STEP) {
      const helped = left.filter((target) => helps(level, target));
      if (!helped.length) continue;
      const distance = helped.reduce((sum, target) => sum + Math.abs(target - level), 0);
      if (!best || helped.length > best.helped.length || (helped.length === best.helped.length && distance < best.distance)) best = { calories: level, helped, distance };
    }
    // Targets no level inside 1200-4500 can fit closely: the nearest level helps them most.
    if (!best) {
      const target = left[0];
      const calories = Math.min(HIGHEST, Math.max(LOWEST, Math.round(target / STEP) * STEP));
      const near = left.filter((t) => Math.min(HIGHEST, Math.max(LOWEST, Math.round(t / STEP) * STEP)) === calories);
      best = { calories, helped: near, distance: 0 };
    }
    const chosen = best.calories;
    const fits = (target: number) => helps(chosen, target) || Math.min(HIGHEST, Math.max(LOWEST, Math.round(target / STEP) * STEP)) === chosen;
    levels.push({ calories: chosen, users: left.filter(fits).length });
    left = left.filter((target) => !fits(target));
  }
  return levels.sort((a, b) => a.calories - b.calories);
};

const percent = (part: number, whole: number) => (whole ? Math.round((part * 100) / whole) : 0);

/** The coverage table from users and published plans (no database, for tests). */
export const coverageRows = (users: CoverageUser[], plans: CoveragePlan[]): CoverageRow[] =>
  DIET_GOALS.flatMap((goal) =>
    COVERAGE_GENDERS.map((gender) => {
      const group = users.filter((user) => user.goal === goal && user.gender === gender);
      const suiting = plans.filter((plan) => planSuitsUser(plan, { goal, gender }) && plan.calories && plan.calories > 0);
      const fits = group.map((user) => fitFor(user.target, suiting));
      const covered = fits.filter((fit) => fit !== 'none').length;
      const wellCovered = fits.filter((fit) => fit === 'well').length;
      const needing = group.filter((_, i) => fits[i] !== 'well').map((user) => user.target);
      return {
        goal,
        gender,
        users: group.length,
        plans: suiting.length,
        covered,
        wellCovered,
        coveredPercent: percent(covered, group.length),
        wellCoveredPercent: percent(wellCovered, group.length),
        levels: calorieLevelsFor(needing),
      };
    }),
  );

export type PlanCoverage = {
  rows: CoverageRow[];
  /** App users counted (with a goal, a gender of female or male, and a daily target). */
  usersCounted: number;
  /** App users left out: no questionnaire answers to work a target from, or no goal or gender. */
  usersSkipped: number;
  publishedPlans: number;
};

/** Reads every app user's answers and every published diet plan, and builds the table. */
export const planCoverage = async (now = new Date()): Promise<PlanCoverage> => {
  const adminRoleId = await getAdminRoleId();
  const [questionnaires, plans] = await Promise.all([
    prisma.questionnaire.findMany({
      where: { userId: { not: null }, ...(adminRoleId ? { user: { OR: [{ roleId: null }, { roleId: { not: adminRoleId } }] } } : {}) },
      select: {
        userId: true,
        goal: true,
        gender: true,
        dateOfBirth: true,
        height: true,
        heightUnit: true,
        weight: true,
        weightUnit: true,
        goalWeight: true,
        calorieAdjustment: true,
        typicalDayType: true,
      },
    }),
    prisma.dietPlan.findMany({ where: FILLED_DIET_PLANS, select: { goal: true, gender: true, calories: true, name: true } }),
  ]);

  const seen = new Set<string>();
  const users: CoverageUser[] = [];
  let skipped = 0;
  for (const answers of questionnaires) {
    // The app reads one questionnaire per user.
    if (!answers.userId || seen.has(answers.userId)) continue;
    seen.add(answers.userId);
    const goal = userGoalKey(answers.goal);
    const gender = userGenderKey(answers.gender);
    const target = dailyCalorieTarget(answers, now);
    if (!goal || !gender || !target) {
      skipped += 1;
      continue;
    }
    users.push({ goal, gender, target });
  }
  return { rows: coverageRows(users, plans), usersCounted: users.length, usersSkipped: skipped, publishedPlans: plans.length };
};
