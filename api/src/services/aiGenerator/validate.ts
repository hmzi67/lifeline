import { allergensOf } from '../../utils/allergens.js';
import type { ExerciseTags } from './constants.js';
import { Macro, macroProblems, macroTargets, maxPortionGrams } from './macros.js';
import type { Per100g } from './usda.js';
/**
 * Deterministic checks on a generated plan. Errors block saving and go back to the agent to fix;
 * warnings are saved with the job for the admin and don't block.
 */

export type CheckResult = { errors: string[]; warnings: string[] };

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** Minutes in a duration like "45 sec", "10 min" or "1.5 minutes"; null when it can't be read. */
export const durationMinutes = (value: string | null | undefined): number | null => {
  const match = String(value ?? '').trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes)$/);
  if (!match) return null;
  const amount = Number(match[1]);
  return match[2].startsWith('s') ? amount / 60 : amount;
};

// ---------------------------------------------------------------- exercise plans

export type ExerciseSpec = { level: string; focusArea: string; weeks: number; daysPerWeek: number; minutesPerSession: number; goal?: string; gender?: string } & ExerciseRules;
export type ExerciseRow = { exerciseId: string; sets: number; reps?: string | null; duration: string };
export type ExercisePlanDraft = {
  name: string;
  description: string;
  weeks: { weekNumber: number; days: { dayOfWeek: string; exercises: ExerciseRow[] }[] }[];
};
/** `met` and `purpose` are optional: older callers and tests have only the name and level. */
export type KnownExercise = { id: string; name: string | null; difficulty: string | null; tags?: ExerciseTags | null; purpose?: string | null; met?: number | null };

/** The batch's yes/no rules, checked by code against each exercise's labels. */
export type ExerciseRules = { noFloorExercises?: boolean; lowImpactOnly?: boolean; bodyweightOnly?: boolean };

/** Plain-language list of the rules that are switched on, for the AI's instructions. */
export const describeRules = (rules: ExerciseRules) => [
  ...(rules.noFloorExercises ? ['no floor exercises (standing or seated only)'] : []),
  ...(rules.lowImpactOnly ? ['low impact only (no jumping or running)'] : []),
  ...(rules.bodyweightOnly ? ['bodyweight only (no equipment)'] : []),
];

/** Rest assumed after every set when estimating how long a session takes. */
export const REST_PER_SET_MIN = 0.5;
/** Accepted session length (sets x (duration + rest)) around the requested minutes. */
export const sessionBand = (minutesPerSession: number) => ({
  /** Below this a plan can't be saved. */
  floor: Math.round(minutesPerSession * 0.6),
  low: Math.round(minutesPerSession * 0.75),
  high: Math.round(minutesPerSession * 1.4),
});

const LEVEL_RANK: Record<string, number> = { beginner: 1, intermediate: 2, advanced: 3 };

/** A beginner's limits (owner decision, Nov 2026). */
export const BEGINNER_MAX_SETS = 4;
export const BEGINNER_MAX_REPS = 20;
/** MET at or above this is a high-intensity move (burpees are about 8); a beginner day has at most one. */
export const HIGH_INTENSITY_MET = 8;

/** Words in an exercise's name or purpose that mark it as a warm-up. */
const WARM_UP_WORDS = /warm|mobility|stretch|march|circle|loosen|jog in place|walk in place|cat.?cow|neck roll|shoulder roll|ankle roll/i;
/** A warm-up by its words, or a gentle move (MET 4 or less) when its MET is known. */
export const isWarmUp = (exercise: Pick<KnownExercise, 'name' | 'purpose' | 'met'>) =>
  WARM_UP_WORDS.test(`${exercise.name ?? ''} ${exercise.purpose ?? ''}`) || (typeof exercise.met === 'number' && exercise.met > 0 && exercise.met <= 4);

/**
 * Reps as a number ("12"), a range ("8-12"), either one "each side" or "per leg". Returns the
 * highest count, or null when it isn't a count at all ("AMRAP", "to failure", "max").
 */
export const repsCount = (reps: string | null | undefined): number | null => {
  const text = String(reps ?? '').trim().toLowerCase();
  if (!text || /amrap|fail|max|as many/.test(text)) return null;
  const match = text.match(/^(\d+)(?:\s*(?:-|–|to)\s*(\d+))?(?:\s*reps?)?(?:\s*(?:each|per|a)\s+(?:side|leg|arm|direction|way))?$/);
  if (!match) return null;
  return Math.max(Number(match[1]), Number(match[2] ?? 0));
};

/** Names that put an exercise on the floor or make it high impact, for exercises with no labels yet. */
const FLOOR_NAME = /plank|crunch|push.?up|press.?up|bridge|lying|supine|prone|mountain climber|sit.?up|dead bug|bird.?dog|leg raise|superman/i;
const STANDING_VARIANT = /wall|incline|standing|chair/i;
const HIGH_IMPACT_NAME = /jump|burpee|sprint|skip|\bhop|plyo|tuck/i;
const EQUIPMENT_NAME = /dumbbell|kettlebell|barbell|band\b|cable|machine|weighted|medicine ball|pull.?up|chin.?up|bench press/i;

/** Labels guessed from the name alone, so a rule is never skipped for an exercise without labels. */
export const guessTagsFromName = (name: string | null | undefined): ExerciseTags => {
  const text = String(name ?? '');
  const equipment = text.match(EQUIPMENT_NAME)?.[0];
  return {
    position: FLOOR_NAME.test(text) && !STANDING_VARIANT.test(text) ? 'floor' : 'standing',
    impact: HIGH_IMPACT_NAME.test(text) ? 'high' : 'low',
    equipment: equipment ? [equipment.toLowerCase()] : [],
  };
};

/** Every check, with the ones that keep users safe listed again under `safety` (publishing is refused on those). */
const runExerciseChecks = (spec: ExerciseSpec, plan: ExercisePlanDraft, known: Map<string, KnownExercise>) => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const safety: string[] = [];
  const unsafe = (message: string) => {
    errors.push(message);
    safety.push(message);
  };
  const beginner = spec.level === 'beginner';

  if (!plan.name?.trim() || plan.name.length > 100) errors.push('The plan needs a name of at most 100 characters.');
  if (!plan.description?.trim()) errors.push('The plan needs a description.');
  const hasRules = !!(spec.noFloorExercises || spec.lowImpactOnly || spec.bodyweightOnly);
  const ruleBreaks = new Set<string>();
  const guessed = new Set<string>();
  const tooHard = new Set<string>();

  const weekNumbers = plan.weeks.map((w) => w.weekNumber).sort((a, b) => a - b);
  const expected = Array.from({ length: spec.weeks }, (_, i) => i + 1);
  if (weekNumbers.join() !== expected.join()) errors.push(`The plan must have exactly weeks ${expected.join(', ')} (got ${weekNumbers.join(', ') || 'none'}).`);

  for (const week of plan.weeks) {
    const label = `Week ${week.weekNumber}`;
    if (week.days.length !== spec.daysPerWeek) errors.push(`${label} must have ${spec.daysPerWeek} workout days (has ${week.days.length}).`);
    // Every plan keeps at least one rest day a week (owner decision).
    if (week.days.length >= 7 || new Set(week.days.map((d) => d.dayOfWeek)).size >= 7) {
      unsafe(`${label} has a workout every day. Keep at least one rest day a week.`);
    }
    const seenDays = new Set<string>();
    for (const day of week.days) {
      const where = `${label} ${day.dayOfWeek}`;
      if (!WEEKDAYS.includes(day.dayOfWeek as (typeof WEEKDAYS)[number])) errors.push(`${where}: day must be one of ${WEEKDAYS.join(', ')}.`);
      if (seenDays.has(day.dayOfWeek)) errors.push(`${where} appears twice.`);
      seenDays.add(day.dayOfWeek);
      if (day.exercises.length < 3 || day.exercises.length > 10) errors.push(`${where}: use 3 to 10 exercises (has ${day.exercises.length}).`);

      const first = day.exercises[0] ? known.get(day.exercises[0].exerciseId) : undefined;
      if (first && !isWarmUp(first)) {
        unsafe(`${where}: start the day with a warm-up or mobility exercise (like marching in place, arm circles or a gentle stretch), not "${first.name}".`);
      }

      let minutes = 0;
      const seenExercises = new Set<string>();
      const intense: string[] = [];
      for (const row of day.exercises) {
        const exercise = known.get(row.exerciseId);
        if (!exercise) {
          errors.push(`${where}: exercise id "${row.exerciseId}" doesn't exist. Use an id from search_exercises or create_exercise.`);
          continue;
        }
        if (seenExercises.has(row.exerciseId)) errors.push(`${where}: "${exercise.name}" is used twice on the same day.`);
        seenExercises.add(row.exerciseId);
        if (!Number.isInteger(row.sets) || row.sets < 1 || row.sets > 6) unsafe(`${where}: "${exercise.name}" needs 1 to 6 sets.`);
        else if (beginner && row.sets > BEGINNER_MAX_SETS) unsafe(`${where}: "${exercise.name}" has ${row.sets} sets; a beginner plan uses at most ${BEGINNER_MAX_SETS}.`);
        // A hold or timed set ("30 sec", "hold 30s") isn't a rep count; its time is checked below.
        const timedReps = /\d+\s*(s|sec|secs|seconds?|min|mins|minutes?)\b/i.test(String(row.reps ?? ''));
        if (beginner && row.reps != null && String(row.reps).trim() && !timedReps) {
          const count = repsCount(row.reps);
          if (count == null) unsafe(`${where}: "${exercise.name}" reps "${row.reps}" must be a number like "12" or "8-12" for beginners (no "AMRAP", "to failure" or "max").`);
          else if (count > BEGINNER_MAX_REPS) unsafe(`${where}: "${exercise.name}" has ${count} reps; a beginner plan uses at most ${BEGINNER_MAX_REPS}.`);
        }
        const perSet = durationMinutes(row.duration);
        if (perSet == null || perSet <= 0 || perSet > 30) {
          errors.push(`${where}: "${exercise.name}" duration "${row.duration}" must look like "45 sec" or "2 min" (per set, at most 30 min).`);
        } else {
          minutes += (perSet + REST_PER_SET_MIN) * row.sets;
        }
        const planRank = LEVEL_RANK[spec.level] ?? 2;
        const exerciseRank = LEVEL_RANK[String(exercise.difficulty ?? '').toLowerCase()];
        if (exerciseRank && exerciseRank > planRank + 1) {
          tooHard.add(`"${exercise.name}" is ${exercise.difficulty}, too hard for a ${spec.level} plan. Replace it everywhere with an easier exercise.`);
        }
        if (typeof exercise.met === 'number' && exercise.met >= HIGH_INTENSITY_MET) intense.push(String(exercise.name));
        if (hasRules) {
          // No labels yet: the name decides, so a rule is never skipped.
          const tags = exercise.tags ?? guessTagsFromName(exercise.name);
          if (!exercise.tags) guessed.add(String(exercise.name));
          if (spec.noFloorExercises && tags.position === 'floor') {
            ruleBreaks.add(`"${exercise.name}" is done on the floor, but this plan allows no floor exercises. Replace it everywhere with a standing or seated exercise.`);
          }
          if (spec.lowImpactOnly && tags.impact === 'high') {
            ruleBreaks.add(`"${exercise.name}" is high impact (jumping or running), but this plan is low impact only. Replace it everywhere with a low-impact exercise.`);
          }
          if (spec.bodyweightOnly && tags.equipment.length) {
            ruleBreaks.add(`"${exercise.name}" needs equipment (${tags.equipment.join(', ')}), but this plan is bodyweight only. Replace it everywhere with a bodyweight exercise.`);
          }
        }
      }
      if (beginner && intense.length > 1) {
        unsafe(`${where} has ${intense.length} high-intensity exercises (${intense.join(', ')}); a beginner day has at most one. Swap the others for gentler ones.`);
      }
      const { floor, low, high } = sessionBand(spec.minutesPerSession);
      // Compare the same rounded number the message shows, so "15 min" never fails a 15 min minimum.
      const shown = Math.round(minutes);
      if (day.exercises.length && (shown < low || shown > high)) {
        // One typical set (45 sec + 30 sec rest) is 1.25 min; tell the model roughly how many to change.
        const sets = Math.max(1, Math.ceil((shown < low ? low - minutes : minutes - high) / 1.25));
        const setsText = `${sets} set${sets === 1 ? '' : 's'}`;
        if (shown < floor) {
          // Half the time the admin asked for is a different plan.
          errors.push(`${where} is too short: about ${shown} min, it must be ${low}-${high} min (add about ${setsText} or an exercise).`);
        } else if (shown < low) {
          // A slightly short day is still usable, so it doesn't block saving (it cost many retries).
          warnings.push(`${where} is a bit short: about ${shown} min, aim for ${low}-${high} min (add about ${setsText} or an exercise).`);
        } else {
          errors.push(`${where} is too long: about ${shown} min, it must be ${low}-${high} min (remove about ${setsText} or an exercise).`);
        }
      }
    }
  }

  // One line per exercise, not one per day it appears on.
  for (const message of [...tooHard, ...ruleBreaks]) unsafe(message);
  if (guessed.size) warnings.push(`These exercises have no labels yet, so the plan's rules were checked from their names only: ${[...guessed].join(', ')}.`);

  const fingerprint = (week: ExercisePlanDraft['weeks'][number]) =>
    JSON.stringify(week.days.map((d) => d.exercises.map((e) => [e.exerciseId, e.sets, e.reps ?? '', e.duration])));
  const prints = plan.weeks.map(fingerprint);
  if (prints.length > 1 && new Set(prints).size === 1) warnings.push('Every week is identical; later weeks should progress (more sets, time or harder variations).');

  return { errors, warnings, safety };
};

export const checkExercisePlan = (spec: ExerciseSpec, plan: ExercisePlanDraft, known: Map<string, KnownExercise>): CheckResult => {
  const { errors, warnings } = runExerciseChecks(spec, plan, known);
  return { errors, warnings };
};

/** Only the checks that keep users safe (rest day, beginner limits, warm-up, the batch's rules). */
export const exerciseSafetyProblems = (spec: ExerciseSpec, plan: ExercisePlanDraft, known: Map<string, KnownExercise>) =>
  runExerciseChecks(spec, plan, known).safety;

/**
 * A duration as saved for the app. The generator reads "2 min" as per set, but the app's timer and
 * calories read minutes as the whole exercise, so with more than one set it is written in seconds.
 */
export const durationForApp = (duration: string, sets: number) => {
  const minutes = durationMinutes(duration);
  if (minutes == null || sets <= 1 || /^\s*\d+(?:\.\d+)?\s*s/i.test(duration)) return duration;
  return `${Math.round(minutes * 60)} sec`;
};

// ---------------------------------------------------------------- diet plans

export type DietSpec = {
  goal: string;
  dietType: string;
  /** The admin's daily range (both or neither); batches made before it have `caloriesPerDay`. */
  caloriesMin?: number;
  caloriesMax?: number;
  caloriesPerDay?: number;
  /** Who the plan is for: all, female or male (PLAN_GENDERS); older batches have none. */
  gender?: string;
  /** Foods no meal may contain (Dairy, Gluten, Eggs, Fish), checked on every ingredient name. */
  freeFrom?: string[];
  days: number;
  mealsPerDay: number;
};
export type DietMealComputed = { mealType: string; name: string; kcal: number; protein: number; carbs: number; fat: number; ingredients: string[]; ingredientList?: { name: string; grams: number }[]; missing: string[] };
export type DietDayComputed = { dayNumber: number; meals: DietMealComputed[] };

/** Daily calories to aim for when the admin didn't set one. */
export const defaultCalories = (goal: string) => (goal === 'weight_loss' ? 1700 : goal === 'weight_gain' ? 2900 : goal === 'build_muscle' ? 2600 : 2200);

/**
 * The daily calories a plan for this goal is usually written at. Users see a plan's portions
 * fitted to their own calories (0.5-2x), so a plan written near the middle of its goal's users
 * fits the most people.
 */
export const goalCalorieRange = (goal: string): { min: number; max: number } =>
  goal === 'weight_loss' ? { min: 1400, max: 2000 } : goal === 'weight_gain' ? { min: 2400, max: 3200 } : goal === 'build_muscle' ? { min: 2300, max: 3000 } : { min: 1800, max: 2400 };

const GOAL_NAMES: Record<string, string> = {
  weight_loss: 'weight-loss',
  weight_gain: 'weight-gain',
  build_muscle: 'muscle-building',
  modify_diet: 'healthy-eating',
  manage_stress: 'stress',
  intermittent_fasting: 'fasting',
};

/**
 * A plain warning when the calories an admin typed don't suit a goal (2800 kcal for weight
 * loss), or null. The batch can still be started: the admin may mean it.
 */
export const calorieGoalWarning = (goal: string, caloriesMin?: number | null, caloriesMax?: number | null): string | null => {
  if (!caloriesMin || !caloriesMax) return null;
  const middle = Math.round((caloriesMin + caloriesMax) / 2);
  const usual = goalCalorieRange(goal);
  if (middle >= usual.min && middle <= usual.max) return null;
  return `About ${middle} kcal a day is ${middle < usual.min ? 'low' : 'high'} for a ${GOAL_NAMES[goal] ?? goal} plan (usually ${usual.min}-${usual.max}).`;
};

const hasCalorieRange = (spec: DietSpec): spec is DietSpec & { caloriesMin: number; caloriesMax: number } =>
  typeof spec.caloriesMin === 'number' && typeof spec.caloriesMax === 'number';

/**
 * A plan's daily calories: what its days aim for (`target`, saved as the plan's calories), where a
 * day must land (`low`-`high`), and where our code leaves a day's portions alone (`fine`). With the
 * admin's range, any day inside it is fine and days outside are brought to its middle; the range
 * is never narrower than 3% either side of the middle, since portions are rounded. Otherwise days
 * aim for one number (the admin's, or one based on the goal): left alone within 5%, checked at 10%.
 */
export const dailyCalories = (spec: DietSpec) => {
  if (hasCalorieRange(spec)) {
    const target = Math.round((spec.caloriesMin + spec.caloriesMax) / 2);
    const low = Math.min(spec.caloriesMin, Math.round(target * 0.97));
    const high = Math.max(spec.caloriesMax, Math.round(target * 1.03));
    return { target, low, high, fine: { low, high } };
  }
  const target = spec.caloriesPerDay ?? defaultCalories(spec.goal);
  return { target, low: target * 0.9, high: target * 1.1, fine: { low: target * 0.95, high: target * 1.05 } };
};

/** The daily calories as the model reads them, e.g. "1600-1900 kcal a day (...)". */
export const caloriesText = (spec: DietSpec) =>
  hasCalorieRange(spec)
    ? `${spec.caloriesMin}-${spec.caloriesMax} kcal a day (every day in this range; aim for about ${dailyCalories(spec).target})`
    : `${dailyCalories(spec).target} kcal a day (each day within 10%)`;

type ScalablePlan = { days: { dayNumber: number; meals: { ingredients: { name: string; grams: number }[] }[] }[] };

/**
 * Scales each day's portions (every ingredient's grams by one factor) so the day lands on the
 * calorie target. Calories come from grams, so this is exact apart from rounding, and the meals
 * and their protein/carb/fat balance stay the same. The model kept over- and undershooting when it
 * had to do this itself. Days already `fine` (by default within 5% of the target) are left alone;
 * days more than 2x off are left for the model, since the menu itself is probably wrong.
 */
export const scalePortionsToTarget = <T extends ScalablePlan>(
  plan: T,
  dayKcal: Map<number, number>,
  target: number,
  fine: { low: number; high: number } = { low: target * 0.95, high: target * 1.05 },
) => {
  const adjusted: { dayNumber: number; fromKcal: number }[] = [];
  const roundGrams = (grams: number) => (grams < 20 ? Math.max(1, Math.round(grams)) : Math.round(grams / 5) * 5);
  const days = plan.days.map((day) => {
    const kcal = dayKcal.get(day.dayNumber) ?? 0;
    if (!kcal || !target || (kcal >= fine.low && kcal <= fine.high)) return day;
    const factor = target / kcal;
    if (factor < 0.5 || factor > 2) return day;
    adjusted.push({ dayNumber: day.dayNumber, fromKcal: Math.round(kcal) });
    return {
      ...day,
      meals: day.meals.map((meal) => ({ ...meal, ingredients: meal.ingredients.map((item) => ({ ...item, grams: roundGrams(item.grams * factor) })) })),
    };
  });
  return { plan: { ...plan, days } as T, adjusted };
};

// ---------------------------------------------------------------- meal sizes within a day

export type MealKind = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'workout';

/** Which kind of meal a meal type is ("Breakfast", "Pre-Workout"); anything unknown counts as a snack. */
export const mealKind = (mealType: string | null | undefined): MealKind => {
  const text = String(mealType ?? '').toLowerCase();
  if (/breakfast|brunch/.test(text)) return 'breakfast';
  if (/lunch/.test(text)) return 'lunch';
  if (/dinner|supper/.test(text)) return 'dinner';
  if (/workout|training/.test(text)) return 'workout';
  return 'snack';
};

/**
 * The usual share of a day's calories for each kind of meal, in percent, for a day of breakfast,
 * lunch, dinner and one small meal (owner decision, Nov 2026). A day can add up while its dinner
 * is half of it, so the day total alone isn't enough.
 */
export const MEAL_SHARES: Record<MealKind, [low: number, high: number]> = {
  breakfast: [20, 30],
  lunch: [25, 35],
  dinner: [25, 35],
  snack: [5, 15],
  workout: [5, 15],
};

/** How far past its range a meal may be before the model hears about it (grams are rounded). */
const SHARE_TOLERANCE = 1;

/**
 * Each meal's share range for one day's meal types. The base ranges only fit a four-meal day, so
 * they are stretched or shrunk by one factor until their middles add up to 100%: three meals get
 * bigger ranges (breakfast about 24-35%), six meals smaller ones (a snack about 4-13%).
 */
export const mealShareBounds = (mealTypes: string[]): { kind: MealKind; low: number; high: number }[] => {
  const kinds = mealTypes.map(mealKind);
  const middles = kinds.reduce((sum, kind) => sum + (MEAL_SHARES[kind][0] + MEAL_SHARES[kind][1]) / 2, 0);
  const factor = middles > 0 ? 100 / middles : 1;
  return kinds.map((kind) => ({ kind, low: Math.min(100, MEAL_SHARES[kind][0] * factor), high: Math.min(100, MEAL_SHARES[kind][1] * factor) }));
};

/** The shares to move a day's meals to: each movable one inside its range, adding up to 100. */
const sharesWithinBounds = (shares: number[], bounds: { low: number; high: number }[], movable: boolean[]) => {
  // Aim a little inside each range, so rounded grams don't push a meal back out.
  const inner = bounds.map((b) => {
    const margin = Math.min(1, (b.high - b.low) / 4);
    return { low: b.low + margin, high: b.high - margin };
  });
  const desired = shares.map((share, i) => (movable[i] ? Math.min(inner[i].high, Math.max(inner[i].low, share)) : share));
  for (let round = 0; round < 12; round++) {
    const diff = 100 - desired.reduce((sum, share) => sum + share, 0);
    if (Math.abs(diff) < 0.01) break;
    const room = desired.map((share, i) => (!movable[i] ? 0 : Math.max(0, diff > 0 ? inner[i].high - share : share - inner[i].low)));
    const totalRoom = room.reduce((sum, r) => sum + r, 0);
    if (totalRoom < 0.01) break;
    // Each meal takes a part of what is left in proportion to its room, never past its range.
    const step = Math.min(Math.abs(diff), totalRoom);
    desired.forEach((share, i) => {
      if (room[i] > 0) desired[i] = share + (Math.sign(diff) * step * room[i]) / totalRoom;
    });
  }
  return desired;
};

/** Each meal's share of its day's calories, in percent; empty for a day without calories. */
export const mealShares = (meals: { kcal: number }[]) => {
  const total = meals.reduce((sum, meal) => sum + meal.kcal, 0);
  return total > 0 ? meals.map((meal) => (meal.kcal * 100) / total) : [];
};

type ShareablePlan = { days: { dayNumber: number; meals: { mealType: string; ingredients: { name: string; grams: number }[] }[] }[] };

/** How much one meal's portions may grow or shrink to fit its share. */
const MEAL_MIN_FACTOR = 0.5;
const MEAL_MAX_FACTOR = 2;

/**
 * Moves calories between a day's meals so each is a normal size for its kind (breakfast 20-30%,
 * lunch and dinner 25-35%, snacks 5-15%, normalised for the day's meals), keeping the day total.
 * All of a meal's ingredients are scaled together, so the dish stays the same; no ingredient
 * grows past its one-meal limit or changes by more than 2x. What this can't reach goes back to
 * the model as an error from checkDietPlan.
 */
export const balanceMealShares = <T extends ShareablePlan>(plan: T, foodOf: (name: string) => Per100g | null) => {
  const adjusted: number[] = [];
  const roundGrams = (grams: number) => (grams < 20 ? Math.max(1, Math.round(grams)) : Math.round(grams / 5) * 5);
  const days = plan.days.map((day) => {
    if (day.meals.length < 2) return day;
    const bounds = mealShareBounds(day.meals.map((meal) => meal.mealType));
    const items = day.meals.map((meal) =>
      meal.ingredients.map((ingredient) => ({ food: foodOf(ingredient.name), from: ingredient.grams, max: Math.max(ingredient.grams, maxPortionGrams(ingredient.name)) })),
    );
    const grams = day.meals.map((meal) => meal.ingredients.map((ingredient) => ingredient.grams));
    const kcalOf = (m: number) => items[m].reduce((sum, item, i) => sum + (item.food ? (item.food.kcal * grams[m][i]) / 100 : 0), 0);
    const outside = (shares: number[]) => shares.some((share, m) => share < bounds[m].low || share > bounds[m].high);
    // A meal held back by a limit leaves its share to the others on the next pass.
    for (let pass = 0; pass < 4; pass++) {
      const kcal = day.meals.map((_, m) => kcalOf(m));
      const total = kcal.reduce((sum, k) => sum + k, 0);
      const shares = mealShares(kcal.map((k) => ({ kcal: k })));
      if (!total || !outside(shares)) break;
      const desired = sharesWithinBounds(shares, bounds, kcal.map((k) => k > 0));
      day.meals.forEach((_, m) => {
        if (!kcal[m]) return;
        const factor = (desired[m] * total) / 100 / kcal[m];
        items[m].forEach((item, i) => {
          if (!item.food) return;
          const low = Math.min(item.from * MEAL_MIN_FACTOR, item.max);
          grams[m][i] = Math.min(item.from * MEAL_MAX_FACTOR, item.max, Math.max(low, grams[m][i] * factor));
        });
      });
    }
    const meals = day.meals.map((meal, m) => ({
      ...meal,
      ingredients: meal.ingredients.map((ingredient, i) => ({ ...ingredient, grams: items[m][i].food && grams[m][i] !== ingredient.grams ? roundGrams(grams[m][i]) : ingredient.grams })),
    }));
    if (!meals.some((meal, m) => meal.ingredients.some((ingredient, i) => ingredient.grams !== day.meals[m].ingredients[i].grams))) return day;
    adjusted.push(day.dayNumber);
    return { ...day, meals };
  });
  return { plan: { ...plan, days } as T, adjusted };
};

/** Goals whose breakfast, lunch and dinner must each carry protein, so a plan scaled down still does. */
export const PROTEIN_GOALS = ['weight_loss', 'build_muscle'];
/** Grams of protein per 100 kcal each main meal needs (6 g is 24% of its calories). */
export const MIN_MEAL_PROTEIN_PER_100_KCAL = 6;

/** Grams of protein per 100 kcal of a meal, or null for a meal without calories. */
export const proteinPer100Kcal = (meal: { kcal: number; protein: number }) => (meal.kcal > 0 ? (meal.protein * 100) / meal.kcal : null);

/** "26-37%" */
const percentRange = (low: number, high: number) => `${Math.round(low)}-${Math.round(high)}%`;

/** The meal-size and protein rules as the model reads them. */
export const mealSizeText = (goal: string) =>
  `Meal sizes: breakfast about ${percentRange(...MEAL_SHARES.breakfast)} of the day's calories, lunch and dinner ${percentRange(...MEAL_SHARES.lunch)} each, snacks and pre/post-workout meals ${percentRange(...MEAL_SHARES.snack)} (a bit more with 3 meals, a bit less with 6). Our code moves portions between meals toward these on every save.` +
  (PROTEIN_GOALS.includes(goal)
    ? ` Every breakfast, lunch and dinner needs at least ${MIN_MEAL_PROTEIN_PER_100_KCAL} g protein per 100 kcal (a 500 kcal lunch: 30 g), so each has a protein food; our code can't add one.`
    : '');

const MEAT = ['chicken', 'beef', 'pork', 'lamb', 'mutton', 'turkey', 'bacon', 'ham', 'sausage', 'veal', 'duck', 'goat'];
const FISH = ['fish', 'salmon', 'tuna', 'cod', 'shrimp', 'prawn', 'sardine', 'mackerel', 'tilapia', 'crab', 'anchovy', 'trout', 'seafood'];
const ANIMAL = ['egg', 'milk', 'cheese', 'yogurt', 'yoghurt', 'butter', 'cream', 'honey', 'whey', 'ghee', 'paneer'];
const GRAINS_AND_LEGUMES = ['rice', 'wheat', 'bread', 'pasta', 'oat', 'barley', 'bean', 'lentil', 'chickpea', 'pea', 'peanut', 'soy', 'tofu', 'corn', 'quinoa'];

/**
 * What to change when portions alone couldn't bring a macro into range. Only foods the diet type
 * allows: a vegetarian plan was told to add chicken, which the next save then rejected.
 */
const macroHints = (type: string): Record<Macro, { low: string; high: string }> => {
  const vegan = type.startsWith('vegan');
  const vegetarian = type === 'vegetarian';
  const paleo = type === 'paleo';
  const keto = type === 'keto';
  const proteinDishes = vegan
    ? 'dal, chana, lobia, rajma, soy or tofu'
    : vegetarian
      ? 'eggs, dal, chana, lobia, dahi or paneer'
      : type === 'pescatarian'
        ? 'fish, eggs, dal, chana, dahi or paneer'
        : paleo
          ? 'chicken, mutton, fish or eggs'
          : keto
            ? 'chicken, mutton, fish, eggs or paneer'
            : 'chicken, mutton, fish, eggs, dal, chana, dahi or paneer';
  const lowCarbFoods = vegan ? 'vegetables, dal or tofu' : vegetarian ? 'vegetables, eggs, paneer or dal' : type === 'pescatarian' ? 'vegetables, fish, eggs or dal' : paleo ? 'vegetables, meat or eggs' : 'vegetables, meat, eggs or dal';
  // Keto and paleo have no bread or rice to fall back on.
  const carbFoods = paleo ? 'fruit, sweet potato or other root vegetables' : 'bread, rice, fruit or lentils';
  return {
    protein: {
      low: `swap a ${keto || paleo ? 'low-protein' : 'bread- or rice-heavy'} meal for a protein dish (${proteinDishes})`,
      high: keto ? 'use smaller meat portions with more ghee, nuts or avocado' : paleo ? 'add fruit, vegetables or nuts' : 'add a portion of bread, rice, fruit or vegetables',
    },
    carbs: { low: `add ${carbFoods} to a meal`, high: `use less ${paleo ? 'fruit and sweet foods' : 'bread, rice and sweets'}, and more ${lowCarbFoods}` },
    fat: { low: vegan ? 'add a little oil, nuts or seeds' : paleo ? 'add a little oil, nuts or avocado' : 'add a little oil, nuts or full-fat dahi', high: 'use less oil, ghee and fried food' },
  };
};

/**
 * Plant foods whose names hold an animal word. Without this a vegan plan with eggplant, coconut
 * milk or peanut butter failed every save, and nothing the model changed could fix it.
 */
const PLANT_LOOKALIKES =
  /\b(egg\s?plants?|butternut|butter\s?beans?|(peanut|almond|cashew|nut|seed|sunflower|cocoa|shea) butter|(coconut|soy|soya|almond|oat|rice|cashew|plant|nut) (milk|cream|yogurt|yoghurt|cheese|butter)|cream of tartar|vegan \w+|beefsteak tomato(es)?)\b/gi;
const withoutLookalikes = (text: string) => text.replace(PLANT_LOOKALIKES, ' ');

const hasWord = (text: string, words: string[]) => words.some((word) => new RegExp(`\\b${word}`, 'i').test(text));

/** `someDays`: only these days are being checked (one meal was made again), so the day count is not. */
export const checkDietPlan = (spec: DietSpec, days: DietDayComputed[], mealTypes: string[], options: { someDays?: boolean } = {}): CheckResult => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { target, low, high } = dailyCalories(spec);
  const allowed = hasCalorieRange(spec) ? `between ${spec.caloriesMin} and ${spec.caloriesMax} kcal` : `within 10% of ${target} kcal`;
  const type = spec.dietType.toLowerCase();

  const dayNumbers = days.map((d) => d.dayNumber).sort((a, b) => a - b);
  const expected = Array.from({ length: spec.days }, (_, i) => i + 1);
  if (!options.someDays && dayNumbers.join() !== expected.join()) errors.push(`The plan must have exactly days ${expected.join(', ')} (got ${dayNumbers.join(', ') || 'none'}).`);

  for (const day of days) {
    const label = `Day ${day.dayNumber}`;
    if (day.meals.length !== spec.mealsPerDay) errors.push(`${label} must have ${spec.mealsPerDay} meals (has ${day.meals.length}).`);
    const names = new Set<string>();
    let kcal = 0;
    let protein = 0;
    let carbs = 0;
    let fat = 0;

    for (const meal of day.meals) {
      const where = `${label} "${meal.name}"`;
      if (!mealTypes.includes(meal.mealType)) errors.push(`${where}: meal type must be one of ${mealTypes.join(', ')}.`);
      if (names.has(meal.name.toLowerCase())) errors.push(`${where} appears twice on the same day.`);
      names.add(meal.name.toLowerCase());
      if (meal.missing.length) errors.push(`${where}: USDA has no match for ${meal.missing.map((m) => `"${m}"`).join(', ')}. Use plain ingredient names like "chicken breast, raw" or "brown rice, cooked".`);
      if (meal.ingredients.length < 2) errors.push(`${where}: list every ingredient with grams (at least 2).`);
      if (spec.freeFrom?.length) {
        const found = allergensOf([meal.name, ...(meal.ingredientList ?? []).map((item) => item.name), ...meal.ingredients]).filter((allergen) => spec.freeFrom!.includes(allergen));
        if (found.length) errors.push(`${where} contains ${found.join(' and ').toLowerCase()}, and this plan must be free of ${spec.freeFrom.join(', ').toLowerCase()}. Replace that ingredient or the dish.`);
      }
      for (const item of meal.ingredientList ?? []) {
        const max = maxPortionGrams(item.name);
        if (item.grams > max) errors.push(`${where}: ${Math.round(item.grams)} g of "${item.name}" is too much for one meal (at most ${max} g). Add another dish or a snack instead of making one food bigger.`);
      }

      const text = withoutLookalikes(meal.ingredients.join(' , '));
      if (type.startsWith('vegan') && (hasWord(text, MEAT) || hasWord(text, FISH) || hasWord(text, ANIMAL))) errors.push(`${where}: a vegan plan can't use meat, fish, eggs, dairy or honey.`);
      if (type === 'vegetarian' && (hasWord(text, MEAT) || hasWord(text, FISH))) errors.push(`${where}: a vegetarian plan can't use meat or fish.`);
      if (type === 'pescatarian' && hasWord(text, MEAT)) errors.push(`${where}: a pescatarian plan can't use meat (fish is fine).`);
      if (type === 'paleo' && hasWord(text, GRAINS_AND_LEGUMES)) warnings.push(`${where}: paleo plans usually avoid grains, legumes and soy.`);

      kcal += meal.kcal;
      protein += meal.protein;
      carbs += meal.carbs;
      fat += meal.fat;
    }

    // Each main meal carries protein: our code can resize what is there, not add a protein food.
    const proteinDishes = macroHints(type).protein.low.match(/\(([^)]*)\)/)?.[1] ?? 'eggs, dal, chicken or dahi';
    for (const meal of day.meals) {
      const kind = mealKind(meal.mealType);
      const perHundred = proteinPer100Kcal(meal);
      if (perHundred == null || !['breakfast', 'lunch', 'dinner'].includes(kind)) continue;
      if (Math.round(perHundred * 10) / 10 >= MIN_MEAL_PROTEIN_PER_100_KCAL) continue;
      if (PROTEIN_GOALS.includes(spec.goal)) {
        errors.push(
          `${label} ${kind} "${meal.name}" has ${perHundred.toFixed(1)} g protein per 100 kcal; every breakfast, lunch and dinner of this plan needs at least ${MIN_MEAL_PROTEIN_PER_100_KCAL} g. Our code can't add protein, so add a protein food to this meal or swap it for a protein dish (${proteinDishes}).`,
        );
      } else {
        warnings.push(`${label} ${kind} "${meal.name}" is low in protein (${perHundred.toFixed(1)} g per 100 kcal; ${MIN_MEAL_PROTEIN_PER_100_KCAL} g or more is better).`);
      }
    }

    // Each meal is a normal size for its kind; our code already moved portions between the meals.
    const shares = mealShares(day.meals);
    if (day.meals.length >= 2 && shares.length) {
      const bounds = mealShareBounds(day.meals.map((meal) => meal.mealType));
      day.meals.forEach((meal, m) => {
        const { low, high, kind } = bounds[m];
        const share = shares[m];
        if (share >= low - SHARE_TOLERANCE && share <= high + SHARE_TOLERANCE) return;
        const name = kind === 'workout' ? 'workout meal' : kind;
        errors.push(
          `${label} ${name} "${meal.name}" is ${Math.round(share)}% of the day's calories; a ${name} should be about ${percentRange(low, high)}. Our code already moved portions between the meals as far as it may, so ${share > high ? 'make this dish lighter or the other meals more filling' : 'make this dish more filling (add a side) or the other meals lighter'}.`,
        );
      });
    }

    if (day.meals.length) {
      // Our code already scaled the portions as far as it may, so "adjust the grams" would send the model in circles.
      if (kcal < low || kcal > high) {
        errors.push(
          `${label}: ${Math.round(kcal)} kcal; must be ${allowed}. Our code already changed the portions as far as it may, so ${kcal < target ? 'add a dish or a snack' : 'remove a dish or swap one for a lighter dish'}.`,
        );
      }
      // Our code already moved the portions toward these on save; what is left needs other dishes.
      for (const problem of macroProblems({ kcal, protein, carbs, fat }, macroTargets(spec.goal, spec.dietType))) {
        const [low, high] = problem.range;
        const tooLow = problem.percent < low;
        if (type === 'keto' && problem.macro === 'carbs' && !tooLow) {
          errors.push(`${label}: ${Math.round(carbs)} g carbs; keto needs 50 g or less (and under 10% of calories). Replace bread, rice, lentils, potatoes and fruit with meat, eggs, paneer and leafy vegetables.`);
          continue;
        }
        errors.push(
          `${label}: ${problem.macro} is ${Math.round(problem.percent)}% of calories; this plan needs ${low}-${high}%. Changing portions can't fix this day, so change a dish: ${macroHints(type)[problem.macro][tooLow ? 'low' : 'high']}.`,
        );
      }
    }
  }

  // The same lunch or dinner on most days is a boring plan however good the numbers are. Breakfasts
  // and snacks may repeat. Not checked when only some days are being made again.
  if (!options.someDays && days.length > 2) {
    const mostDays = Math.ceil(days.length / 2);
    const times = new Map<string, { label: string; days: Set<number> }>();
    for (const day of days) {
      for (const meal of day.meals) {
        if (!/lunch|dinner/i.test(meal.mealType)) continue;
        const key = `${meal.mealType}|${meal.name.trim().toLowerCase()}`.toLowerCase();
        const entry = times.get(key) ?? { label: `${meal.mealType} "${meal.name}"`, days: new Set<number>() };
        entry.days.add(day.dayNumber);
        times.set(key, entry);
      }
    }
    for (const { label, days: onDays } of times.values()) {
      if (onDays.size > mostDays) errors.push(`${label} is on ${onDays.size} of ${days.length} days; use it on at most ${mostDays} and put a different dish of the cuisine on the others.`);
    }
  }

  const menus = days.map((d) => d.meals.map((m) => m.name.toLowerCase()).sort().join('|'));
  if (menus.length > 1 && new Set(menus).size < Math.ceil(menus.length / 2)) warnings.push('Many days repeat the same menu; add more variety.');

  return { errors, warnings };
};
