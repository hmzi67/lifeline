/**
 * The order of the exercise plan list for one app user. The server is the only place plans are
 * ranked; the app keeps this order (it only moves the user's active plan to the top).
 *
 * 1. Underweight users: weight-loss plans last.
 * 2. How well the plan suits the user's physical limitations (plansForLimitations, which also
 *    leaves out largely unsuitable plans).
 * 3. Users without an exercise goal (diet-only goals): plans without a goal first.
 * 4. Plans nearest the user's fitness level.
 * 5. Plans working the body areas the user wants to focus on.
 * 6. The database order (by id), so the list is the same every time.
 */
import { levelDistance } from './planLevel.js';
import { plansForLimitations } from './planLimitations.js';
import { GOAL_NAME_WORDS } from './planGoals.js';

/** The onboarding focus areas ("Full Body", "Shoulders", "Chest", "Arms", "Back", "Belly", "Legs"). */
const AREA_WORDS: [string, RegExp][] = [
  ['full body', /full[\s-]*body|total[\s-]*body|whole[\s-]*body/],
  ['shoulders', /shoulders?/],
  ['chest', /chest|\bpecs?\b/],
  ['arms', /\barms?\b|biceps?|triceps?/],
  ['back', /\bback\b/],
  // The admin's exercise option is "Belly / Core".
  ['belly', /belly|\bcore\b|\babs\b|abdominal/],
  ['legs', /\blegs?\b|glutes?|quads?|hamstrings?|calf|calves/],
];
const FULL_BODY = 'full body';

/** The focus areas named in some text ("Belly / Core, Legs" -> belly, legs), case-insensitive. */
export const focusAreasIn = (texts: (string | null | undefined)[]): string[] => {
  const text = texts.filter(Boolean).join(', ').toLowerCase();
  return AREA_WORDS.filter(([, words]) => words.test(text)).map(([area]) => area);
};

type ScheduledExercise = { exercise?: { purpose?: string | null } | null };
type FocusPlan = {
  focusAreas?: string[] | null;
  exercisePlanWeeks?: { exercisePlanSchedule?: ScheduledExercise[] }[];
};

/**
 * The areas a plan works on: its own focus areas, or, for plans made before plans had them, the
 * areas its exercises' purposes name (the admin stores an exercise's focus areas there).
 */
export const planFocusAreas = (plan: FocusPlan): string[] => {
  const own = focusAreasIn(plan.focusAreas ?? []);
  if (own.length) return own;
  const purposes = (plan.exercisePlanWeeks ?? []).flatMap((week) =>
    (week.exercisePlanSchedule ?? []).map((row) => row.exercise?.purpose),
  );
  return focusAreasIn(purposes);
};

/**
 * How well a plan's areas fit the user's: one point for each of the user's areas the plan works,
 * half a point when the only common ground is that one side is Full Body (it suits everyone).
 */
export const focusOverlap = (planAreas: string[], userAreas: string[]): number => {
  if (!planAreas.length || !userAreas.length) return 0;
  const matches = userAreas.filter((area) => planAreas.includes(area)).length;
  if (matches) return matches;
  return planAreas.includes(FULL_BODY) || userAreas.includes(FULL_BODY) ? 0.5 : 0;
};

const isWeightLossPlan = (plan: { goal?: string | null; name?: string | null }) =>
  plan.goal === 'weight_loss' || GOAL_NAME_WORDS.weight_loss.some((words) => (plan.name ?? '').toLowerCase().includes(words));

export type PlanViewer = {
  fitnessLevel?: string | null;
  /** The user's onboarding focus areas, as stored. */
  focusAreas?: string[] | null;
  /**
   * True when the user has no exercise goal (a diet-only goal, or none): plans without a goal, or
   * for that same goal, come first.
   */
  preferNoGoal?: boolean;
  /** The user's goal key (planGoals), if any. */
  goal?: string | null;
  /** Underweight users see weight-loss plans last. */
  underweight?: boolean;
  limitations?: string[];
  /** Plans the user started: never left out for their limitations. */
  startedIds?: string[];
};

type RankablePlan = {
  id: string;
  level?: string | null;
  goal?: string | null;
  name?: string | null;
  focusAreas?: string[] | null;
  exercisePlanWeeks?: { exercisePlanSchedule?: { exercise?: { name?: string | null; purpose?: string | null } | null }[] }[];
};

export const rankPlansFor = <T extends RankablePlan>(plans: T[], viewer: PlanViewer) => {
  const userAreas = focusAreasIn(viewer.focusAreas ?? []);
  const byFit = plans
    .map((plan, index) => ({
      plan,
      index,
      goal: viewer.preferNoGoal && plan.goal && plan.goal !== viewer.goal ? 1 : 0,
      level: levelDistance(plan.level, viewer.fitnessLevel),
      focus: focusOverlap(planFocusAreas(plan), userAreas),
    }))
    .sort((a, b) => a.goal - b.goal || a.level - b.level || b.focus - a.focus || a.index - b.index)
    .map((entry) => entry.plan);
  // A stable sort on suitability, so the order above holds among equally suitable plans.
  const ranked = plansForLimitations(byFit, viewer.limitations ?? [], viewer.startedIds ?? []);
  if (!viewer.underweight) return ranked;
  return [...ranked.filter((plan) => !isWeightLossPlan(plan)), ...ranked.filter(isWeightLossPlan)];
};
