/** Shared values for the AI plan generator (batches of draft plans made by an LLM agent). */

export const PLAN_KINDS = ['diet', 'exercise'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

/** Where a batch gets its pictures from: generated to match the real meal or exercise, or uploaded by an admin. */
export const MEDIA_SOURCES = ['ai_generated', 'admin_upload'] as const;
export type MediaSource = (typeof MEDIA_SOURCES)[number];

/** A batch's saved source as it works now: older batches could choose stock photos, which are no longer used. */
export const mediaSourceOf = (saved: string | null | undefined): MediaSource =>
  saved === 'ai_generated' || saved === 'stock' || saved === 'stock_or_ai' ? 'ai_generated' : 'admin_upload';

export const BATCH_STATUS = {
  queued: 'queued',
  running: 'running',
  /** Every job finished, whether or not each one succeeded. */
  completed: 'completed',
  cancelled: 'cancelled',
} as const;

export const JOB_STATUS = {
  queued: 'queued',
  running: 'running',
  succeeded: 'succeeded',
  /** A draft was saved but still fails some checks; an admin should look before publishing. */
  needsAttention: 'needs_attention',
  failed: 'failed',
  cancelled: 'cancelled',
} as const;
export type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];

/** Jobs still waiting for or holding the worker. */
export const OPEN_JOB_STATUSES: string[] = [JOB_STATUS.queued, JOB_STATUS.running];

/** Choices the admin form offers; they match the app's onboarding options. */
/** Keys from PLAN_GOALS (utils/planGoals.ts); a published plan keeps its goal, and the app lists it for that goal. */
export const DIET_GOALS = ['weight_loss', 'weight_gain', 'build_muscle', 'modify_diet', 'manage_stress', 'intermittent_fasting'] as const;

/**
 * What each goal asks of a plan, beyond its calories and macros (which code sets). Every one
 * reaches the goal the safe way: steady, on ordinary home food, with no crash-diet tricks.
 */
const GOAL_BRIEFS: Record<string, string> = {
  weight_loss:
    'steady, safe weight loss: filling home meals with protein and fibre at every meal (pulses, vegetables, lean meat, eggs, yoghurt) so the lower calories are easy to keep to. No skipped meals, no juice-only or "detox" days, no slimming teas or supplements',
  weight_gain:
    'gradual, healthy weight gain: more of ordinary nourishing food (whole grains, pulses, dairy, nuts, eggs, meat) spread over the day, not sugar, fried snacks or fizzy drinks',
  build_muscle:
    'building muscle: a protein dish at every meal and enough carbohydrate to train on, from ordinary food. No protein powders or supplements unless the admin asks for them',
  intermittent_fasting:
    "eating inside an 8-hour window (16:8) at maintenance calories: the day's meals are all eaten within those 8 hours, each one filling, with protein and fibre so the fasting hours are comfortable. No snacks outside the window. Say in the description that people with diabetes, and anyone pregnant or under 18, should not fast without a doctor",
  modify_diet:
    'healthier everyday eating at maintenance calories: balanced home meals with more vegetables, fruit, whole grains and pulses, and less fried food, sugar and refined flour',
  manage_stress:
    'regular, steady meals at maintenance calories that keep energy even through the day: whole grains, pulses, nuts, seeds, leafy greens, yoghurt, and oily fish where the diet type allows it, with little caffeine, sugar or fried food. Describe the plan as supporting a calm daily routine and make no medical claims',
};

/** Goals an exercise batch can be for; none means the plans are for everyone. */
export const EXERCISE_GOALS = ['weight_loss', 'weight_gain', 'build_muscle', 'manage_stress'] as const;

const EXERCISE_GOAL_BRIEFS: Record<string, string> = {
  weight_loss: 'burning calories steadily: full-body sessions that keep moving, at a pace this level can hold, with no long rests',
  weight_gain: 'gaining healthy weight: strength work first, little cardio',
  build_muscle: 'building muscle: strength exercises with enough sets, each muscle group rested before it is worked again',
  manage_stress: 'easing stress: gentle, unhurried movement (stretching, mobility, slow controlled exercises), nothing all-out',
};

/** An exercise batch's goal as the model reads it. */
export const exerciseGoalText = (goal: string | undefined) => (goal && EXERCISE_GOAL_BRIEFS[goal] ? `${goal} (${EXERCISE_GOAL_BRIEFS[goal]})` : 'general fitness, for anyone');

/** Who a diet plan is for; the values are the admin Diet editor's Target Gender ones. */
export const PLAN_GENDERS = ['all', 'female', 'male'] as const;

/** Who a plan is for, as the model reads it. */
export const genderText = (gender: string | undefined) => (gender === 'female' ? 'women' : gender === 'male' ? 'men' : 'anyone, men and women');

/** A diet plan's free (cheat) day comes every this many plan days (owner decision). */
export const FREE_DAY_EVERY = 7;
/** A diet batch's weekly free day: on unless the admin turned it off (batches made before the choice get it too). */
export const hasFreeDay = (spec: Record<string, unknown>) => spec.freeDay !== false;

/** How long an AI diet plan runs; its menu (the batch's `days`) repeats over it in the app. */
export const PLAN_LENGTH_DAYS = 28;

/** A goal as the model reads it: the key, plus what it means for the goals whose key doesn't say. */
export const goalText = (goal: string) => (GOAL_BRIEFS[goal] ? `${goal} (${GOAL_BRIEFS[goal]})` : goal);
export const DIET_TYPES = [
  'Traditional',
  'Vegetarian',
  'Keto',
  'Pescatarian',
  'Vegan (Plant diet)',
  'Paleo',
  'Mediterranean',
  'Diabetes type 1',
  'Diabetes type 2',
  'High-Protein',
  'Calorie-Cutting',
  'High Calories',
] as const;
export const EXERCISE_LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export const FOCUS_AREAS = ['Full Body', 'Shoulders', 'Chest', 'Arms', 'Back', 'Belly', 'Legs'] as const;

/** Labels on an exercise that the code checks a batch's rules against. */
export const EXERCISE_POSITIONS = ['standing', 'seated', 'floor'] as const;
export const EXERCISE_IMPACTS = ['low', 'high'] as const;
export type ExerciseTags = { position: (typeof EXERCISE_POSITIONS)[number]; impact: (typeof EXERCISE_IMPACTS)[number]; equipment: string[] };

/** What a job keeps for the admin's review (ai_generation_jobs.review_data). */
export type PendingMedia = Record<string, { image?: string; videoUrl?: string }>;
export type NutritionSource = { ingredient: string; usdaMatch: string; kcalPer100g: number };
/** openProblems: checks a diet plan still fails; it was saved anyway so single meals can be made again. */
/**
 * missingPictures: meals or exercises that had no picture after the picture step (missingCover: the
 * plan had no cover). coachIssues: the coach review's must-fix items an exercise plan still has;
 * it can't be published until a new version (Retry or Apply ideas) fixes them.
 */
export type ReviewData = {
  pendingMedia?: PendingMedia;
  nutritionSources?: NutritionSource[];
  suggestions?: string[];
  openProblems?: string[];
  missingPictures?: string[];
  missingCover?: boolean;
  coachIssues?: string[];
};

/** Heading of the still-failing checks in a job's message; the list under it is rewritten when a meal is made again. */
export const OPEN_PROBLEMS_HEADING = 'Saved, but these checks still fail. Open the plan and press "Make this meal again" on a meal of each day listed:';
export const OPEN_PROBLEMS_FIXED = 'The checks that failed earlier now pass. The coach review has not seen this plan, so read it before publishing.';

/** A job message with its still-failing-checks section replaced by the given list. */
export const withOpenProblems = (message: string | null | undefined, problems: string[]) => {
  const blocks = (message ?? '').split('\n\n').filter((block) => block.trim() && !block.startsWith(OPEN_PROBLEMS_HEADING) && block !== OPEN_PROBLEMS_FIXED);
  const first = problems.length ? `${OPEN_PROBLEMS_HEADING}\n${problems.map((p) => `• ${p}`).join('\n')}` : OPEN_PROBLEMS_FIXED;
  return [first, ...blocks].join('\n\n');
};

export const LIMITS = {
  maxPlansPerBatch: 30,
  maxCostCapUsd: 100,
  /** Roughly what one plan costs (Nov 2026: diet $0.60-0.70); Retry/Apply ideas need this much left. */
  typicalPlanCostUsd: 0.8,
  /** A running job whose lock is older than this was cut off (e.g. the API restarted). */
  staleJobMs: 15 * 60_000,
  /** A job is tried at most this many times before it is marked failed. */
  maxAttempts: 2,
  /** Writing and reviewing one plan may not run longer than this (pictures are timed separately). */
  jobTimeoutMs: 10 * 60_000,
  /**
   * Time allowed for a plan's pictures and videos. Running out only leaves some pictures missing;
   * the plan itself is kept. Shorter than staleJobMs, which is counted from the start of this step.
   */
  mediaTimeoutMs: 12 * 60_000,
  workerTickMs: 10_000,
};
